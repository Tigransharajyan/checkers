package com.checkers.engine.ai;

import java.util.ArrayList;
import java.util.List;

/**
 * Compact search move: source and destination indices, mask of captured squares, whether a man is
 * crowned during the move, and the full landing path for converting back to an engine move.
 */
public record FastMove(int from, int to, int captured, boolean crowns, int[] path) {

    public boolean isCapture() {
        return captured != 0;
    }

    int captureCount() {
        return Integer.bitCount(captured);
    }

    /**
     * Identity used by the transposition table, killers and history. Capture routes that differ
     * only in intermediate landings reach the same position and share a key.
     */
    long key() {
        return from | (long) to << 5 | (long) (captured & 0xFFFF_FFFFL) << 10;
    }

    public List<String> pathAlgebraic() {
        List<String> squares = new ArrayList<>(path.length);
        for (int sq : path) {
            squares.add(Geometry.algebraic(sq));
        }
        return squares;
    }

    @Override
    public String toString() {
        return String.join("-", pathAlgebraic());
    }
}
