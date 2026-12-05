package com.checkers.service;

import com.checkers.engine.Board;
import com.checkers.engine.CheckersRulesEngine;
import com.checkers.engine.EngineMove;
import com.checkers.engine.Piece;
import com.checkers.engine.PieceType;
import com.checkers.engine.Square;
import com.checkers.model.enums.BotDifficulty;
import com.checkers.model.enums.PieceColor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * JUnit checks for BotService. Each test specifies a behavior or regression boundary; helper
 * methods build the required test data.
 */
class BotServiceTest {

    private BotService botService;
    private CheckersRulesEngine engine;

    /**
     * Creates the engine and bot for isolated legality and move-selection checks.
     */
    @BeforeEach
    void setUp() {
        botService = new BotService();
        engine = new CheckersRulesEngine();
    }

    /**
     * Checks that the bot selects a mandatory capture from legal moves.
     */
    @Test
    void choosesCaptureWhenMandatory() {
        Board board = new Board(PieceColor.WHITE);
        board.set(Square.parse("c3"), new Piece(PieceColor.WHITE, PieceType.MAN));
        board.set(Square.parse("d4"), new Piece(PieceColor.BLACK, PieceType.MAN));

        EngineMove move = botService.chooseMove(board, BotDifficulty.HARD);

        assertNotNull(move);
        assertTrue(move.isCapture());
        assertTrue(engine.legalMoves(board).stream().anyMatch(m -> m.equals(move)));
    }

    /**
     * Checks that the bot can select a legal move in the standard starting position.
     */
    @Test
    void returnsMoveOnInitialPosition() {
        Board board = engine.createInitialBoard();
        EngineMove move = botService.chooseMove(board, BotDifficulty.EASY);
        assertNotNull(move);
        assertTrue(move.path().size() >= 2);
    }

    /**
     * Checks that the hard bot prefers a capture that wins the game.
     */
    @Test
    void hardPrefersWinningCapture() {
        // White can capture black's last piece
        Board board = new Board(PieceColor.WHITE);
        board.set(Square.parse("c3"), new Piece(PieceColor.WHITE, PieceType.MAN));
        board.set(Square.parse("d4"), new Piece(PieceColor.BLACK, PieceType.MAN));
        board.set(Square.parse("a1"), new Piece(PieceColor.WHITE, PieceType.MAN));

        EngineMove move = botService.chooseMove(board, BotDifficulty.HARD);
        assertNotNull(move);
        assertTrue(move.isCapture());
    }

    /**
     * Every level, from every position of many random games, answers with a move from the rules
     * engine's legal list (so mandatory capture and full capture chains are always respected).
     */
    @Test
    void everyLevelPlaysOnlyLegalMovesThroughoutRandomGames() {
        BotService fastBot = new BotService(new Random(11), 15);
        Random random = new Random(7);
        int checked = 0;
        for (int game = 0; game < 12; game++) {
            Board board = engine.createInitialBoard();
            for (int ply = 0; ply < 120 && !engine.legalMoves(board).isEmpty(); ply++) {
                List<EngineMove> legal = engine.legalMoves(board);
                for (BotDifficulty level : BotDifficulty.values()) {
                    assertThat(legal).contains(fastBot.chooseMove(board, level));
                    checked++;
                }
                board = engine.applyMove(board, legal.get(random.nextInt(legal.size())).pathAlgebraic()).board();
            }
        }
        assertThat(checked).isGreaterThan(1_000);
    }

    /**
     * Gives one man to take two: after e3-d4 Black must capture c5xe3, and d2xf4xh6 takes the
     * capturing man and g5. Only a bot that looks past the sacrifice finds it.
     */
    @Test
    void hardFindsTwoForOneShot() {
        Board board = position(PieceColor.WHITE,
                "e3", "WM", "d2", "WM", "c1", "WM", "f2", "WM", "g1", "WM",
                "c5", "BM", "g5", "BM", "a7", "BM", "b8", "BM");

        EngineMove move = new BotService(new Random(1), 300).chooseMove(board, BotDifficulty.HARD);

        assertThat(move.toString()).isEqualTo("e3-d4");
    }

    /**
     * c3-d4 walks into e5xc3 for nothing. HARD and MEDIUM never play it; EASY sometimes does, the
     * kind of oversight a beginner makes, but not every time.
     */
    @Test
    void onlyEasyEverHangsAMan() {
        Board board = position(PieceColor.WHITE, "c3", "WM", "a1", "WM", "e5", "BM", "h8", "BM");
        BotService bot = new BotService(new Random(5), 100);

        assertThat(bot.chooseMove(board, BotDifficulty.HARD).toString()).isNotEqualTo("c3-d4");
        int mediumBlunders = 0;
        int easyBlunders = 0;
        int tries = 300;
        for (int i = 0; i < tries; i++) {
            mediumBlunders += "c3-d4".equals(bot.chooseMove(board, BotDifficulty.MEDIUM).toString()) ? 1 : 0;
            easyBlunders += "c3-d4".equals(bot.chooseMove(board, BotDifficulty.EASY).toString()) ? 1 : 0;
        }
        assertThat(mediumBlunders).isZero();
        assertThat(easyBlunders).isBetween(tries / 20, tries * 2 / 3);
    }

    /**
     * A hard bot answer, from the opening and with the full production budget, stays within the
     * time the interface can wait for.
     */
    @Test
    void hardAnswersWithinItsTimeBudget() {
        Board board = engine.createInitialBoard();
        long start = System.nanoTime();

        EngineMove move = botService.chooseMove(board, BotDifficulty.HARD);

        long elapsedMs = (System.nanoTime() - start) / 1_000_000;
        assertThat(engine.legalMoves(board)).contains(move);
        assertThat(elapsedMs).isLessThan(BotService.DEFAULT_THINK_MS + 500);
    }

    /**
     * Requested think times are clamped to the engine's range, and null means the default.
     */
    @Test
    void thinkTimeIsClampedToTheSupportedRange() {
        assertThat(BotService.thinkTimeMs(null)).isEqualTo(BotService.DEFAULT_THINK_MS);
        assertThat(BotService.thinkTimeMs(0)).isEqualTo(BotService.MIN_THINK_MS);
        assertThat(BotService.thinkTimeMs(5_000)).isEqualTo(5_000);
        assertThat(BotService.thinkTimeMs(60_000)).isEqualTo(BotService.MAX_THINK_MS);
    }

    /**
     * More think time does not make EASY or MEDIUM search longer (they keep their fixed depth and
     * mistakes; the time is only their pause), while HARD gets the time as its search budget.
     */
    @Test
    void onlyHardSpendsTheThinkTimeSearching() {
        Board board = engine.createInitialBoard();
        for (BotDifficulty level : new BotDifficulty[]{BotDifficulty.EASY, BotDifficulty.MEDIUM}) {
            long start = System.nanoTime();
            botService.chooseMove(board, level, BotService.MAX_THINK_MS);
            assertThat((System.nanoTime() - start) / 1_000_000).as("%s search ms", level).isLessThan(1_000);
            assertThat(botService.thinkingDelayMs(level, 3_000)).isEqualTo(3_000);
        }
        assertThat(botService.thinkingDelayMs(BotDifficulty.HARD, 3_000)).isZero();
    }

    private static Board position(PieceColor turn, String... squaresAndCodes) {
        Board board = new Board(turn);
        for (int i = 0; i < squaresAndCodes.length; i += 2) {
            board.set(Square.parse(squaresAndCodes[i]), Piece.fromCode(squaresAndCodes[i + 1]));
        }
        return board;
    }
}
