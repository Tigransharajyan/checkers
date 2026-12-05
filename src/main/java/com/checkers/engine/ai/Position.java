package com.checkers.engine.ai;

import com.checkers.engine.Board;
import com.checkers.engine.Piece;
import com.checkers.engine.Square;
import com.checkers.model.enums.PieceColor;

/**
 * Immutable bitboard position for search: masks of White pieces, Black pieces and kings plus the
 * side to move. Applying a move returns a new position.
 */
public record Position(int white, int black, int kings, boolean whiteToMove) {

    /**
     * Converts a rules-engine board into a search position.
     */
    public static Position from(Board board) {
        int white = 0;
        int black = 0;
        int kings = 0;
        for (int sq = 0; sq < Geometry.SQUARES; sq++) {
            Piece piece = board.get(Square.of(Geometry.file(sq), Geometry.rank(sq)));
            if (piece == null) {
                continue;
            }
            int bit = Geometry.bit(sq);
            if (piece.color() == PieceColor.WHITE) {
                white |= bit;
            } else {
                black |= bit;
            }
            if (piece.isKing()) {
                kings |= bit;
            }
        }
        return new Position(white, black, kings, board.turn() == PieceColor.WHITE);
    }

    int own() {
        return whiteToMove ? white : black;
    }

    int opponent() {
        return whiteToMove ? black : white;
    }

    int occupied() {
        return white | black;
    }

    int pieceCount() {
        return Integer.bitCount(white | black);
    }

    /**
     * Plays a generated move: the piece leaves its source, captured pieces disappear and the turn
     * passes to the opponent.
     */
    Position apply(FastMove move) {
        int fromBit = Geometry.bit(move.from());
        int toBit = Geometry.bit(move.to());
        boolean king = (kings & fromBit) != 0 || move.crowns();
        int own = (own() & ~fromBit) | toBit;
        int opponent = opponent() & ~move.captured();
        int nextKings = kings & ~fromBit & ~move.captured();
        nextKings = king ? nextKings | toBit : nextKings & ~toBit;
        return whiteToMove
                ? new Position(own, opponent, nextKings, false)
                : new Position(opponent, own, nextKings, true);
    }
}
