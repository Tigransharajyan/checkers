package com.checkers.engine.ai;

import java.util.ArrayList;
import java.util.List;

/**
 * Fast bitboard move generator mirroring {@link com.checkers.engine.CheckersRulesEngine} exactly:
 * mandatory capture, men capturing backwards, flying kings, captured pieces staying on the board as
 * obstacles until the chain ends, and a man crowned mid-chain continuing as a king. Every complete
 * capture branch is a separate move, as in the rules engine.
 */
final class MoveGenerator {

    private static final int MAX_PATH = 16;

    private MoveGenerator() {
    }

    /**
     * Returns the legal moves of the side to move: captures when any exist, otherwise quiet moves.
     */
    static List<FastMove> legalMoves(Position position) {
        List<FastMove> captures = captures(position);
        return captures.isEmpty() ? quietMoves(position) : captures;
    }

    static List<FastMove> captures(Position position) {
        List<FastMove> out = new ArrayList<>();
        int own = position.own();
        int opponent = position.opponent();
        boolean white = position.whiteToMove();
        for (int pieces = own; pieces != 0; pieces &= pieces - 1) {
            int sq = Integer.numberOfTrailingZeros(pieces);
            boolean king = (position.kings() & Geometry.bit(sq)) != 0;
            int[] path = new int[MAX_PATH];
            path[0] = sq;
            // The moving piece has left its source square, so it no longer blocks its own scans.
            CaptureContext context = new CaptureContext(white, opponent,
                    position.occupied() & ~Geometry.bit(sq), !king, path, out);
            context.explore(sq, king, 0, 1);
        }
        return out;
    }

    static List<FastMove> quietMoves(Position position) {
        List<FastMove> out = new ArrayList<>();
        int empty = ~position.occupied();
        boolean white = position.whiteToMove();
        int crownRow = white ? Geometry.WHITE_CROWN_ROW : Geometry.BLACK_CROWN_ROW;
        int[] forward = white ? Geometry.WHITE_FORWARD : Geometry.BLACK_FORWARD;
        for (int pieces = position.own(); pieces != 0; pieces &= pieces - 1) {
            int sq = Integer.numberOfTrailingZeros(pieces);
            if ((position.kings() & Geometry.bit(sq)) != 0) {
                addKingSlides(sq, empty, out);
                continue;
            }
            for (int dir : forward) {
                int to = Geometry.NEXT[dir][sq];
                if (to >= 0 && (empty & Geometry.bit(to)) != 0) {
                    boolean crowns = (crownRow & Geometry.bit(to)) != 0;
                    out.add(new FastMove(sq, to, 0, crowns, new int[]{sq, to}));
                }
            }
        }
        return out;
    }

    /**
     * Counts quiet moves of one side without building move objects; used for mobility.
     */
    static int quietMoveCount(int own, int kings, int occupied, boolean white) {
        int empty = ~occupied;
        int[] forward = white ? Geometry.WHITE_FORWARD : Geometry.BLACK_FORWARD;
        int count = 0;
        for (int pieces = own; pieces != 0; pieces &= pieces - 1) {
            int sq = Integer.numberOfTrailingZeros(pieces);
            if ((kings & Geometry.bit(sq)) != 0) {
                for (int dir = 0; dir < 4; dir++) {
                    for (int to = Geometry.NEXT[dir][sq]; to >= 0 && (empty & Geometry.bit(to)) != 0;
                         to = Geometry.NEXT[dir][to]) {
                        count++;
                    }
                }
                continue;
            }
            for (int dir : forward) {
                int to = Geometry.NEXT[dir][sq];
                if (to >= 0 && (empty & Geometry.bit(to)) != 0) {
                    count++;
                }
            }
        }
        return count;
    }

    private static void addKingSlides(int sq, int empty, List<FastMove> out) {
        for (int dir = 0; dir < 4; dir++) {
            for (int to = Geometry.NEXT[dir][sq]; to >= 0 && (empty & Geometry.bit(to)) != 0;
                 to = Geometry.NEXT[dir][to]) {
                out.add(new FastMove(sq, to, 0, false, new int[]{sq, to}));
            }
        }
    }

    /**
     * Depth-first exploration of one piece's capture chains. Captured pieces stay in the occupancy
     * mask, so they block landings and king scans until the chain is complete.
     */
    private record CaptureContext(boolean white, int opponent, int occupied, boolean startedAsMan,
                                  int[] path, List<FastMove> out) {

        /**
         * Tries every next jump from {@code current}. Returns whether at least one jump exists; a
         * branch with no further jump is recorded as a complete move.
         */
        boolean explore(int current, boolean king, int captured, int length) {
            boolean any = false;
            for (int dir = 0; dir < 4; dir++) {
                any |= king
                        ? exploreKingDirection(current, dir, captured, length)
                        : exploreManDirection(current, dir, captured, length);
            }
            return any;
        }

        private boolean exploreManDirection(int current, int dir, int captured, int length) {
            int enemy = Geometry.NEXT[dir][current];
            if (enemy < 0 || !capturable(enemy, captured)) {
                return false;
            }
            int landing = Geometry.NEXT[dir][enemy];
            if (landing < 0 || (occupied & Geometry.bit(landing)) != 0) {
                return false;
            }
            jump(landing, false, captured | Geometry.bit(enemy), length);
            return true;
        }

        private boolean exploreKingDirection(int current, int dir, int captured, int length) {
            int enemy = -1;
            boolean any = false;
            for (int sq = Geometry.NEXT[dir][current]; sq >= 0; sq = Geometry.NEXT[dir][sq]) {
                int bit = Geometry.bit(sq);
                if ((captured & bit) != 0) {
                    break;
                }
                if ((occupied & bit) == 0) {
                    if (enemy >= 0) {
                        jump(sq, true, captured | Geometry.bit(enemy), length);
                        any = true;
                    }
                    continue;
                }
                if (enemy >= 0 || (opponent & bit) == 0) {
                    break;
                }
                enemy = sq;
            }
            return any;
        }

        private boolean capturable(int sq, int captured) {
            int bit = Geometry.bit(sq);
            return (opponent & bit) != 0 && (captured & bit) == 0;
        }

        private void jump(int landing, boolean wasKing, int captured, int length) {
            path[length] = landing;
            int crownRow = white ? Geometry.WHITE_CROWN_ROW : Geometry.BLACK_CROWN_ROW;
            boolean king = wasKing || (crownRow & Geometry.bit(landing)) != 0;
            if (!explore(landing, king, captured, length + 1)) {
                int[] fullPath = new int[length + 1];
                System.arraycopy(path, 0, fullPath, 0, length + 1);
                out.add(new FastMove(fullPath[0], landing, captured, startedAsMan && king, fullPath));
            }
        }
    }
}
