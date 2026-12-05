package com.checkers.engine.ai;

/**
 * Static evaluation in heuristic units (a man is 100), from the point of view of the side to
 * move. Terms: material with kings weighted, man advancement that grows towards the endgame,
 * centre control, back-rank guard while the opponent has no king, edge penalty, king placement on
 * the long diagonals, mobility, a bonus for trading down when ahead and scaling of drawish king
 * endings.
 */
public final class Evaluator {

    static final int MAN = 100;
    static final int KING = 280;

    private static final int MOBILITY_WEIGHT = 2;
    private static final int TRADE_DOWN_DIVISOR = 64;
    private static final int FULL_BOARD = 24;
    private static final int GUARD_MIN_PIECES = 10;

    /** Advancement bonus by rank from the man's own side; rank 8 never holds a man. */
    private static final int[] ADVANCE = {0, 2, 4, 7, 11, 17, 26, 0};
    private static final int CENTRE = 6;
    private static final int INNER_CENTRE = 4;
    private static final int EDGE = -5;
    private static final int STRONG_GUARD = 14;
    private static final int WEAK_GUARD = 6;
    private static final int MAIN_ROAD = 25;
    private static final int DOUBLE_ROAD = 10;

    /** Square tables in White's orientation; Black uses index {@code 31 - sq}. */
    private static final int[] MAN_SQUARE = new int[Geometry.SQUARES];
    private static final int[] MAN_ADVANCE = new int[Geometry.SQUARES];
    private static final int[] GUARD = new int[Geometry.SQUARES];
    private static final int[] KING_SQUARE = new int[Geometry.SQUARES];
    private static final int MAIN_DIAGONAL;

    static {
        int mainDiagonal = 0;
        for (int sq = 0; sq < Geometry.SQUARES; sq++) {
            int file = Geometry.file(sq);
            int rank = Geometry.rank(sq);
            MAN_ADVANCE[sq] = ADVANCE[rank];
            int square = 0;
            if (file >= 2 && file <= 5 && rank >= 2 && rank <= 5) {
                square += CENTRE;
                if (file >= 3 && file <= 4 && rank >= 3 && rank <= 4) {
                    square += INNER_CENTRE;
                }
            }
            if (file == 0 || file == 7) {
                square += EDGE;
            }
            MAN_SQUARE[sq] = square;
            if (rank == 0) {
                GUARD[sq] = file == 2 || file == 4 ? STRONG_GUARD : WEAK_GUARD;
            }
            if (file == rank) {
                KING_SQUARE[sq] = MAIN_ROAD;
                mainDiagonal |= Geometry.bit(sq);
            } else if (file + rank == 6 || file + rank == 8) {
                KING_SQUARE[sq] = DOUBLE_ROAD;
            }
        }
        MAIN_DIAGONAL = mainDiagonal;
    }

    private Evaluator() {
    }

    /**
     * Scores the position for the side to move; positive is good for that side.
     */
    public static int evaluate(Position position) {
        int score = whiteScore(position);
        return position.whiteToMove() ? score : -score;
    }

    private static int whiteScore(Position p) {
        int kings = p.kings();
        int whiteKings = p.white() & kings;
        int blackKings = p.black() & kings;
        int whiteMen = p.white() & ~kings;
        int blackMen = p.black() & ~kings;
        int total = p.pieceCount();

        int material = MAN * (Integer.bitCount(whiteMen) - Integer.bitCount(blackMen))
                + KING * (Integer.bitCount(whiteKings) - Integer.bitCount(blackKings));
        int score = material;
        score += menScore(whiteMen, false, total, blackKings == 0)
                - menScore(blackMen, true, total, whiteKings == 0);
        score += kingScore(whiteKings, false) - kingScore(blackKings, true);
        score += MOBILITY_WEIGHT * (MoveGenerator.quietMoveCount(p.white(), kings, p.occupied(), true)
                - MoveGenerator.quietMoveCount(p.black(), kings, p.occupied(), false));
        // When ahead, fewer pieces on the board make the advantage easier to convert.
        score += material * (FULL_BOARD - total) / TRADE_DOWN_DIVISOR;
        return scaleDrawishEnding(score, whiteMen, blackMen, whiteKings, blackKings);
    }

    private static int menScore(int men, boolean rotate, int total, boolean opponentHasNoKing) {
        // Advancement matters more as the board empties: from x1 at the start to about x2.5.
        int advanceScale = 36 - total;
        boolean guard = opponentHasNoKing && total > GUARD_MIN_PIECES;
        int advance = 0;
        int score = 0;
        for (int bits = men; bits != 0; bits &= bits - 1) {
            int sq = Integer.numberOfTrailingZeros(bits);
            int idx = rotate ? 31 - sq : sq;
            advance += MAN_ADVANCE[idx];
            score += MAN_SQUARE[idx];
            if (guard) {
                score += GUARD[idx];
            }
        }
        return score + advance * advanceScale / 12;
    }

    private static int kingScore(int kingMask, boolean rotate) {
        int score = 0;
        for (int bits = kingMask; bits != 0; bits &= bits - 1) {
            int sq = Integer.numberOfTrailingZeros(bits);
            score += KING_SQUARE[rotate ? 31 - sq : sq];
        }
        return score;
    }

    /**
     * Kings-only endings with two kings against one are drawn, and three against one cannot be won
     * while the lone king holds the long diagonal; shrink the score so search does not chase them.
     */
    private static int scaleDrawishEnding(int score, int whiteMen, int blackMen, int whiteKings,
                                          int blackKings) {
        if (whiteMen != 0 || blackMen != 0 || whiteKings == 0 || blackKings == 0) {
            return score;
        }
        int white = Integer.bitCount(whiteKings);
        int black = Integer.bitCount(blackKings);
        int strong = Math.max(white, black);
        int weak = Math.min(white, black);
        if (strong <= 2) {
            return score / 16;
        }
        int weakKings = white < black ? whiteKings : blackKings;
        if (strong == 3 && weak == 1 && (weakKings & MAIN_DIAGONAL) != 0) {
            return score / 8;
        }
        return score;
    }
}
