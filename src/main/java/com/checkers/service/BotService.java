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
 * The player-chosen think time is HARD's search budget. EASY and MEDIUM keep their fixed depth and
 * mistake rate, so more time does not make them stronger; for them it is only the pause before the
 * reply. Every level only ever plays moves from the rules engine's legal list.
 */
@Service
@Slf4j
public class BotService {

    /** Shortest selectable think time: effectively an instant reply, still enough for HARD's search. */
    public static final int MIN_THINK_MS = 100;
    /** Think time of games created without a choice, including games stored before the option. */
    public static final int DEFAULT_THINK_MS = 1_000;
    public static final int MAX_THINK_MS = 15_000;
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
    private final int defaultThinkMs;

    public BotService() {
        this(null, DEFAULT_THINK_MS);
    }

    /**
     * Test hook: a seeded random source makes EASY/MEDIUM reproducible, and a shorter default think
     * time keeps bot-versus-bot matches fast. A null random source uses ThreadLocalRandom.
     */
    BotService(RandomGenerator random, int defaultThinkMs) {
        this.fixedRandom = random;
        this.defaultThinkMs = defaultThinkMs;
    }

    /**
     * Normalizes a requested think time: null gives the default, and values are clamped to
     * {@link #MIN_THINK_MS}..{@link #MAX_THINK_MS}.
     */
    public static int thinkTimeMs(Integer requested) {
        if (requested == null) {
            return DEFAULT_THINK_MS;
        }
        return Math.max(MIN_THINK_MS, Math.min(MAX_THINK_MS, requested));
    }

    /**
     * Chooses a move with this service's default think time.
     */
    public EngineMove chooseMove(Board board, BotDifficulty difficulty) {
        return chooseMove(board, difficulty, defaultThinkMs);
    }

    /**
     * Chooses a legal move for the side to move at the given difficulty (MEDIUM when null). HARD
     * searches for up to {@code thinkMs}. Returns null when no legal move exists.
     */
    public EngineMove chooseMove(Board board, BotDifficulty difficulty, int thinkMs) {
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
            case HARD -> chooseHard(root, thinkMs);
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
     * Pause before the bot starts choosing its move. EASY and MEDIUM decide almost instantly, so
     * they wait the whole think time; HARD spends that time searching instead.
     */
    public long thinkingDelayMs(BotDifficulty difficulty, int thinkMs) {
        return difficulty == BotDifficulty.HARD ? 0L : thinkMs;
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

    private FastMove chooseHard(Position root, int thinkMs) {
        Searcher.Result result = new Searcher(true, HARD_TT_BITS).searchBest(root, HARD_MAX_DEPTH, thinkMs);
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
