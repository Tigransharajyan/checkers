package com.checkers.engine.ai;

import com.checkers.engine.Board;
import com.checkers.engine.CheckersRulesEngine;
import com.checkers.engine.EngineMove;
import com.checkers.engine.MoveResult;
import com.checkers.engine.Piece;
import com.checkers.engine.PieceType;
import com.checkers.engine.Square;
import com.checkers.model.enums.PieceColor;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Random;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The search engine's bitboard generator must produce exactly the rules engine's legal moves, and
 * applying a move must give the same position, or the bot could misjudge or play illegal moves.
 */
class MoveGeneratorParityTest {

    private static final int GAMES = 300;
    private static final int MAX_PLIES = 200;

    private final CheckersRulesEngine rules = new CheckersRulesEngine();

    @Test
    void generatorMatchesRulesEngineOverRandomGames() {
        Random random = new Random(42);
        int positions = 0;
        for (int game = 0; game < GAMES; game++) {
            Board board = game % 3 == 0 ? randomKingsPosition(random) : rules.createInitialBoard();
            for (int ply = 0; ply < MAX_PLIES; ply++) {
                List<EngineMove> legal = rules.legalMoves(board);
                Position position = Position.from(board);
                List<FastMove> fast = MoveGenerator.legalMoves(position);
                assertThat(paths(fast)).as("moves in %s", board).isEqualTo(enginePaths(legal));
                positions++;
                if (legal.isEmpty()) {
                    break;
                }
                FastMove chosen = fast.get(random.nextInt(fast.size()));
                MoveResult result = rules.applyMove(board, chosen.pathAlgebraic());
                assertThat(result.success()).isTrue();
                assertThat(position.apply(chosen)).as("after %s in %s", chosen, board)
                        .isEqualTo(Position.from(result.board()));
                board = result.board();
            }
        }
        assertThat(positions).isGreaterThan(10_000);
    }

    @Test
    void manCrownedMidCaptureContinuesAsFlyingKing() {
        // b6xd8 crowns on d8; only a king can then take f6 from a distance and land on g5 or h4.
        Board board = new Board(PieceColor.WHITE);
        board.set(Square.parse("b6"), new Piece(PieceColor.WHITE, PieceType.MAN));
        board.set(Square.parse("c7"), new Piece(PieceColor.BLACK, PieceType.MAN));
        board.set(Square.parse("f6"), new Piece(PieceColor.BLACK, PieceType.MAN));
        board.set(Square.parse("h8"), new Piece(PieceColor.BLACK, PieceType.MAN));

        List<FastMove> moves = MoveGenerator.legalMoves(Position.from(board));

        assertThat(paths(moves)).containsExactly("b6-d8-g5", "b6-d8-h4")
                .isEqualTo(enginePaths(rules.legalMoves(board)));
        assertThat(moves).allMatch(move -> move.crowns() && move.captureCount() == 2);
    }

    private Board randomKingsPosition(Random random) {
        Board board = new Board(random.nextBoolean() ? PieceColor.WHITE : PieceColor.BLACK);
        int pieces = 4 + random.nextInt(10);
        for (int i = 0; i < pieces; i++) {
            int sq = random.nextInt(Geometry.SQUARES);
            Square square = Square.of(Geometry.file(sq), Geometry.rank(sq));
            PieceColor color = i % 2 == 0 ? PieceColor.WHITE : PieceColor.BLACK;
            boolean crownRow = color == PieceColor.WHITE ? square.rank() == 7 : square.rank() == 0;
            PieceType type = crownRow || random.nextInt(3) == 0 ? PieceType.KING : PieceType.MAN;
            board.set(square, new Piece(color, type));
        }
        return board;
    }

    private static Set<String> paths(List<FastMove> moves) {
        return moves.stream().map(FastMove::toString).collect(Collectors.toCollection(TreeSet::new));
    }

    private static Set<String> enginePaths(List<EngineMove> moves) {
        return moves.stream().map(EngineMove::toString).collect(Collectors.toCollection(TreeSet::new));
    }
}
