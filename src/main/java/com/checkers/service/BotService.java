package com.checkers.service;

import com.checkers.engine.Board;
import com.checkers.engine.CheckersRulesEngine;
import com.checkers.engine.EngineMove;
import com.checkers.engine.ai.Evaluator;
import com.checkers.engine.ai.FastMove;
import com.checkers.engine.ai.Position;
import com.checkers.engine.ai.Searcher;
import com.checkers.model.enums.BotDifficulty;
import com.checkers.model.enums.PieceColor;
import com.checkers.websocket.dto.MoveMessage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.concurrent.ThreadLocalRandom;
import java.util.random.RandomGenerator;

/**
 * Bot opponent with three distinct playing styles over one bitboard alpha-beta engine.
 * <ul>
 *   <li>EASY looks two plies ahead without resolving exchanges, sometimes only one ply (so it
 *   overlooks the reply to its move), and picks moves with a soft preference for better scores. It
 *   plays sensible-looking moves but drops pieces to simple shots.</li>
 *   <li>MEDIUM searches four plies plus forced captures, with the full evaluation, and now and then
 *   plays a slightly inferior move.</li>
 *   <li>HARD runs iterative deepening with a transposition table and move ordering under a time
 *   budget, always playing the best move found.</li>
 * </ul>
 * Every level only ever plays moves from the rules engine's legal list.
 */
@Service
@Slf4j
public class BotService {

    static final long HARD_TIME_BUDGET_MS = 1_000L;
    private static final int HARD_MAX_DEPTH = 64;
    private static final int HARD_TT_BITS = 20;

    private static final int MEDIUM_DEPTH = 4;
    private static final int MEDIUM_TT_BITS = 16;
    private static final double MEDIUM_SLIP_CHANCE = 0.15;
    private static final int MEDIUM_SLIP_MARGIN = 35;

    private static final int EASY_DEPTH = 2;
    private static final int EASY_TT_BITS = 10;
    private static final double EASY_OVERSIGHT_CHANCE = 0.35;
    /** Softmax temperature in evaluation units: a move a man worse is picked e^-2.5 as often. */
    private static final double EASY_TEMPERATURE = 40.0;

    private static final int DRAW_EVAL_WINDOW = 60;
    private static final int DRAW_MAX_PIECES = 7;

    private final CheckersRulesEngine rulesEngine = new CheckersRulesEngine();
    private final RandomGenerator fixedRandom;
    private final long hardBudgetMs;

    public BotService() {
        this(null, HARD_TIME_BUDGET_MS);
    }

    /**
     * Test hook: a seeded random source makes EASY/MEDIUM reproducible, and a shorter HARD budget
     * keeps bot-versus-bot matches fast. A null random source uses ThreadLocalRandom.
     */
    BotService(RandomGenerator random, long hardBudgetMs) {
        this.fixedRandom = random;
        this.hardBudgetMs = hardBudgetMs;
    }

    /**
     * Chooses a legal move for the side to move at the given difficulty (MEDIUM when null).
     * Returns null when no legal move exists.
     */
    public EngineMove chooseMove(Board board, BotDifficulty difficulty) {
        List<EngineMove> legal = rulesEngine.legalMoves(board);
        if (legal.isEmpty()) {
            return null;
        }
        if (legal.size() == 1) {
            return legal.get(0);
        }
        Position root = Position.from(board);
        FastMove choice = switch (difficulty == null ? BotDifficulty.MEDIUM : difficulty) {
            case EASY -> chooseEasy(root);
            case MEDIUM -> chooseMedium(root);
            case HARD -> chooseHard(root);
        };
        return toEngineMove(choice, legal);
    }

    /**
     * Retains an unsupported legacy signature and throws UnsupportedOperationException. The working
     * move-selection method accepts a Board rather than a game id.
     */
    public MoveMessage chooseMove(Long gameId, BotDifficulty difficulty) {
        throw new UnsupportedOperationException("Use chooseMove(Board, BotDifficulty)");
    }

    /**
     * Returns a small randomized presentation delay. HARD already spends up to its time budget
     * searching, so its extra pause is the shortest.
     */
    public long thinkingDelayMs(BotDifficulty difficulty) {
        RandomGenerator random = random();
        return switch (difficulty == null ? BotDifficulty.MEDIUM : difficulty) {
            case EASY -> 500L + random.nextLong(600);
            case MEDIUM -> 500L + random.nextLong(700);
            case HARD -> 200L + random.nextLong(400);
        };
    }

    /**
     * Heuristically recognizes a balanced king ending without an immediate capture. Used only to
     * offer or accept an agreed draw, never to force an automatic result.
     */
    public boolean considersDraw(Board board) {
        int pieces = board.countPieces(PieceColor.WHITE) + board.countPieces(PieceColor.BLACK);
        boolean whiteKing = board.occupiedAlgebraic().containsValue("WK");
        boolean blackKing = board.occupiedAlgebraic().containsValue("BK");
        return pieces <= DRAW_MAX_PIECES && whiteKing && blackKing
                && rulesEngine.legalMoves(board).stream().noneMatch(EngineMove::isCapture)
                && Math.abs(Evaluator.evaluate(Position.from(board))) <= DRAW_EVAL_WINDOW;
    }

    private FastMove chooseEasy(Position root) {
        RandomGenerator random = random();
        // Sometimes the easy bot does not consider the reply at all, like a beginner who only
        // looks at their own move.
        int depth = random.nextDouble() < EASY_OVERSIGHT_CHANCE ? 1 : EASY_DEPTH;
        List<Searcher.ScoredMove> scored = new Searcher(false, EASY_TT_BITS).scoreAll(root, depth);
        int best = scored.get(0).score();
        double[] weights = new double[scored.size()];
        double total = 0;
        for (int i = 0; i < weights.length; i++) {
            weights[i] = Math.exp((scored.get(i).score() - best) / EASY_TEMPERATURE);
            total += weights[i];
        }
        double pick = random.nextDouble() * total;
        for (int i = 0; i < weights.length; i++) {
            pick -= weights[i];
            if (pick <= 0) {
                return scored.get(i).move();
            }
        }
        return scored.get(0).move();
    }

    private FastMove chooseMedium(Position root) {
        List<Searcher.ScoredMove> scored = new Searcher(true, MEDIUM_TT_BITS).scoreAll(root, MEDIUM_DEPTH);
        Searcher.ScoredMove best = scored.get(0);
        RandomGenerator random = random();
        if (Math.abs(best.score()) >= Searcher.WIN / 2 || random.nextDouble() >= MEDIUM_SLIP_CHANCE) {
            return best.move();
        }
        // An occasional small inaccuracy: a different move that looks nearly as good.
        List<Searcher.ScoredMove> close = scored.stream()
                .skip(1)
                .filter(candidate -> candidate.score() >= best.score() - MEDIUM_SLIP_MARGIN)
                .toList();
        return close.isEmpty() ? best.move() : close.get(random.nextInt(close.size())).move();
    }

    private FastMove chooseHard(Position root) {
        Searcher.Result result = new Searcher(true, HARD_TT_BITS).searchBest(root, HARD_MAX_DEPTH, hardBudgetMs);
        log.debug("Hard bot: depth {}, score {}, nodes {}", result.depth(), result.score(), result.nodes());
        return result.move();
    }

    /**
     * Maps the search move back to the rules engine's move with the same full path. The generators
     * are tested to agree; if they ever do not, a legal move is still played.
     */
    private EngineMove toEngineMove(FastMove choice, List<EngineMove> legal) {
        List<String> path = choice.pathAlgebraic();
        for (EngineMove move : legal) {
            if (move.pathAlgebraic().equals(path)) {
                return move;
            }
        }
        log.warn("Bot move {} is not in the rules engine's legal list; playing {}", choice, legal.get(0));
        return legal.get(0);
    }

    private RandomGenerator random() {
        return fixedRandom != null ? fixedRandom : ThreadLocalRandom.current();
    }
}
