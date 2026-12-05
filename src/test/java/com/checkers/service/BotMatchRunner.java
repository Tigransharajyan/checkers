package com.checkers.service;

import com.checkers.engine.Board;
import com.checkers.engine.CheckersRulesEngine;
import com.checkers.engine.DrawState;
import com.checkers.engine.EngineMove;
import com.checkers.engine.GameOutcome;
import com.checkers.engine.MoveResult;
import com.checkers.model.enums.BotDifficulty;
import com.checkers.model.enums.PieceColor;

import java.util.List;
import java.util.Random;

/**
 * Plays bot-versus-bot games under the real rules and automatic draw rules, validating every move
 * through the rules engine. Each pair of games swaps colours and starts from the same random
 * opening so neither side gets the easier half.
 */
final class BotMatchRunner {

    private static final int MAX_PLIES = 300;

    private final CheckersRulesEngine rules = new CheckersRulesEngine();
    private final long hardBudgetMs;
    private final int openingPlies;

    BotMatchRunner(long hardBudgetMs, int openingPlies) {
        this.hardBudgetMs = hardBudgetMs;
        this.openingPlies = openingPlies;
    }

    /** Wins, draws and losses of the first level, plus the slowest move seen at either level. */
    record Tally(int wins, int draws, int losses, long slowestMoveMs) {
        double score() {
            return (wins + draws / 2.0) / (wins + draws + losses);
        }

        @Override
        public String toString() {
            return String.format("+%d =%d -%d (%.0f%%), slowest move %d ms",
                    wins, draws, losses, score() * 100, slowestMoveMs);
        }
    }

    Tally match(BotDifficulty first, BotDifficulty second, int pairs, long seed) {
        int wins = 0;
        int draws = 0;
        int losses = 0;
        long slowest = 0;
        for (int pair = 0; pair < pairs; pair++) {
            for (int swap = 0; swap < 2; swap++) {
                long gameSeed = seed * 1_000 + pair;
                PieceColor firstColor = swap == 0 ? PieceColor.WHITE : PieceColor.BLACK;
                GameResult result = play(firstColor == PieceColor.WHITE ? first : second,
                        firstColor == PieceColor.WHITE ? second : first, gameSeed);
                slowest = Math.max(slowest, result.slowestMoveMs());
                if (result.winner() == null) {
                    draws++;
                } else if (result.winner() == firstColor) {
                    wins++;
                } else {
                    losses++;
                }
            }
        }
        return new Tally(wins, draws, losses, slowest);
    }

    record GameResult(PieceColor winner, long slowestMoveMs) {
    }

    GameResult play(BotDifficulty white, BotDifficulty black, long seed) {
        Random random = new Random(seed);
        BotService whiteBot = new BotService(new Random(seed * 31 + 1), hardBudgetMs);
        BotService blackBot = new BotService(new Random(seed * 31 + 2), hardBudgetMs);
        Board board = rules.createInitialBoard();
        DrawState draws = DrawState.start(board);
        long slowest = 0;
        for (int ply = 0; ply < MAX_PLIES; ply++) {
            if (board.outcome() != GameOutcome.IN_PROGRESS) {
                break;
            }
            List<EngineMove> legal = rules.legalMoves(board);
            EngineMove move;
            if (ply < openingPlies) {
                move = legal.get(random.nextInt(legal.size()));
            } else {
                boolean whiteToMove = board.turn() == PieceColor.WHITE;
                long start = System.nanoTime();
                move = (whiteToMove ? whiteBot : blackBot).chooseMove(board, whiteToMove ? white : black);
                slowest = Math.max(slowest, (System.nanoTime() - start) / 1_000_000);
            }
            MoveResult result = rules.applyMove(board, move.pathAlgebraic());
            if (!result.success()) {
                throw new AssertionError("Bot played an illegal move " + move + " in " + board);
            }
            draws.record(board, result.move(), result.board());
            if (draws.reason(result.board(), rules) != null) {
                result.board().setOutcome(GameOutcome.DRAW);
            }
            board = result.board();
        }
        PieceColor winner = switch (board.outcome()) {
            case WHITE_WINS -> PieceColor.WHITE;
            case BLACK_WINS -> PieceColor.BLACK;
            case DRAW, IN_PROGRESS -> null;
        };
        return new GameResult(winner, slowest);
    }
}
