package com.checkers.engine.ai;

/**
 * Index geometry of the 32 dark squares used by the search engine. Square index is
 * {@code rank * 4 + file / 2}; bit {@code i} of a mask stands for square {@code i}. Rotating the
 * board by 180 degrees maps index {@code i} to {@code 31 - i}.
 */
final class Geometry {

    static final int SQUARES = 32;
    /** Rank 8, where White men are crowned. */
    static final int WHITE_CROWN_ROW = 0xF000_0000;
    /** Rank 1, where Black men are crowned. */
    static final int BLACK_CROWN_ROW = 0x0000_000F;

    /** Directions: 0 = up-right, 1 = up-left (White forward), 2 = down-right, 3 = down-left. */
    static final int[] WHITE_FORWARD = {0, 1};
    static final int[] BLACK_FORWARD = {2, 3};

    private static final int[] FILE_STEP = {1, -1, 1, -1};
    private static final int[] RANK_STEP = {1, 1, -1, -1};

    /** NEXT[direction][square] is the diagonal neighbour or -1 at the board edge. */
    static final int[][] NEXT = new int[4][SQUARES];

    static {
        for (int sq = 0; sq < SQUARES; sq++) {
            for (int dir = 0; dir < 4; dir++) {
                int file = file(sq) + FILE_STEP[dir];
                int rank = rank(sq) + RANK_STEP[dir];
                NEXT[dir][sq] = file < 0 || file > 7 || rank < 0 || rank > 7 ? -1 : index(file, rank);
            }
        }
    }

    private Geometry() {
    }

    static int index(int file, int rank) {
        return rank * 4 + file / 2;
    }

    static int rank(int sq) {
        return sq >> 2;
    }

    static int file(int sq) {
        return 2 * (sq & 3) + (rank(sq) & 1);
    }

    static int bit(int sq) {
        return 1 << sq;
    }

    static String algebraic(int sq) {
        return "" + (char) ('a' + file(sq)) + (char) ('1' + rank(sq));
    }
}
