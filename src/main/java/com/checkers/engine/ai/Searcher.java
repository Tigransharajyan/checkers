package com.checkers.engine.ai;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.SplittableRandom;

/**
 * Negamax alpha-beta search over {@link Position}. Features: iterative deepening under a deadline,
 * transposition table, captures and crowning ordered first, killer and history heuristics for
 * quiet moves, a one-reply extension for forced moves, capture quiescence (captures are mandatory,
 * so a position with a pending capture is never evaluated statically) and repetition detection on
 * the current line. One instance serves one search on one thread.
 */
public final class Searcher {

    public static final int WIN = 100_000;
    private static final int INF = 1_000_000;
    private static final int MATE_BOUND = WIN - 1_000;
    private static final int MAX_PLY = 96;
    private static final int TIME_CHECK_MASK = 1023;
    private static final int EXACT = 0;
    private static final int LOWER = 1;
    private static final int UPPER = 2;
    /** Stop deepening when this share of the budget is used: the next depth would not finish. */
    private static final double DEEPEN_CUTOFF = 0.45;

    private static final long[][] ZOBRIST = new long[4][Geometry.SQUARES];
    private static final long ZOBRIST_BLACK_TO_MOVE;

    static {
        SplittableRandom random = new SplittableRandom(0x5EED_C4EC_4E25L);
        for (long[] table : ZOBRIST) {
            for (int sq = 0; sq < Geometry.SQUARES; sq++) {
                table[sq] = random.nextLong();
            }
        }
        ZOBRIST_BLACK_TO_MOVE = random.nextLong();
    }

    private final boolean quiescence;
    private final int ttMask;
    private final long[] ttKeys;
    private final long[] ttMoves;
    private final int[] ttScores;
    private final byte[] ttDepths;
    private final byte[] ttFlags;
    private final long[][] killers = new long[MAX_PLY][2];
    private final int[] history = new int[Geometry.SQUARES * Geometry.SQUARES];
    private final long[] lineHashes = new long[MAX_PLY + 1];

    private long nodes;
    private long deadline = Long.MAX_VALUE;
    private boolean aborted;

    /**
     * @param quiescence whether forced capture sequences are resolved past the nominal depth
     * @param ttBits     log2 of the transposition table size
     */
    public Searcher(boolean quiescence, int ttBits) {
        this.quiescence = quiescence;
        int size = 1 << ttBits;
        this.ttMask = size - 1;
        this.ttKeys = new long[size];
        this.ttMoves = new long[size];
        this.ttScores = new int[size];
        this.ttDepths = new byte[size];
        this.ttFlags = new byte[size];
    }

    /** Best move with its score and the deepest fully or partially completed iteration. */
    public record Result(FastMove move, int score, int depth, long nodes) {
    }

    /** A root move paired with its exact score at a fixed depth. */
    public record ScoredMove(FastMove move, int score) {
    }

    /**
     * Iterative deepening until {@code maxDepth} or the time budget runs out. Always returns a
     * legal move for a position that has one; returns null when the side to move has none.
     */
    public Result searchBest(Position root, int maxDepth, long budgetMillis) {
        List<FastMove> moves = MoveGenerator.legalMoves(root);
        if (moves.isEmpty()) {
            return null;
        }
        long start = System.nanoTime();
        deadline = start + budgetMillis * 1_000_000L;
        if (moves.size() == 1) {
            return new Result(moves.get(0), 0, 0, 0);
        }
        orderMoves(moves, 0, 0L);
        FastMove best = moves.get(0);
        int bestScore = 0;
        int reached = 0;
        for (int depth = 1; depth <= maxDepth; depth++) {
            ScoredMove iteration = searchRoot(root, moves, depth);
            if (iteration != null) {
                best = iteration.move();
                bestScore = iteration.score();
                reached = depth;
                moves.remove(best);
                moves.add(0, best);
            }
            if (aborted || Math.abs(bestScore) >= MATE_BOUND) {
                break;
            }
            if (System.nanoTime() - start > (long) (budgetMillis * 1_000_000L * DEEPEN_CUTOFF)) {
                break;
            }
        }
        return new Result(best, bestScore, reached, nodes);
    }

    /**
     * Exact score of every root move at a fixed depth (full window per move). Used by the weaker
     * levels, which pick among good-but-not-best moves and therefore need true scores rather than
     * the bounds plain alpha-beta gives for non-best moves.
     */
    public List<ScoredMove> scoreAll(Position root, int depth) {
        deadline = Long.MAX_VALUE;
        List<ScoredMove> scored = new ArrayList<>();
        for (FastMove move : MoveGenerator.legalMoves(root)) {
            lineHashes[0] = hash(root);
            int score = -negamax(root.apply(move), depth - 1, -INF, INF, 1);
            scored.add(new ScoredMove(move, score));
        }
        scored.sort(Comparator.comparingInt(ScoredMove::score).reversed());
        return scored;
    }

    private ScoredMove searchRoot(Position root, List<FastMove> moves, int depth) {
        lineHashes[0] = hash(root);
        int alpha = -INF;
        ScoredMove best = null;
        for (FastMove move : moves) {
            int score = best == null
                    ? -negamax(root.apply(move), depth - 1, -INF, INF, 1)
                    : principalVariation(root.apply(move), depth - 1, alpha, INF, 1);
            if (aborted) {
                break;
            }
            if (best == null || score > alpha) {
                alpha = score;
                best = new ScoredMove(move, score);
            }
        }
        return best;
    }

    private int negamax(Position position, int depth, int alpha, int beta, int ply) {
        if ((++nodes & TIME_CHECK_MASK) == 0 && System.nanoTime() > deadline) {
            aborted = true;
        }
        if (aborted) {
            return 0;
        }
        long key = hash(position);
        if (isRepetition(key, ply)) {
            return 0;
        }
        lineHashes[ply] = key;

        List<FastMove> moves = MoveGenerator.legalMoves(position);
        if (moves.isEmpty()) {
            // No pieces or no legal move: the side to move has lost. Prefer quicker wins.
            return -(WIN - ply);
        }
        boolean forcedCapture = moves.get(0).isCapture();
        if (ply >= MAX_PLY - 1 || (depth <= 0 && !(quiescence && forcedCapture))) {
            return Evaluator.evaluate(position);
        }

        int slot = (int) key & ttMask;
        long ttMove = 0L;
        if (ttKeys[slot] == key) {
            ttMove = ttMoves[slot];
            if (depth > 0 && ttDepths[slot] >= depth) {
                int stored = fromTable(ttScores[slot], ply);
                int flag = ttFlags[slot];
                if (flag == EXACT
                        || (flag == LOWER && stored >= beta)
                        || (flag == UPPER && stored <= alpha)) {
                    return stored;
                }
            }
        }

        orderMoves(moves, ply, ttMove);
        int originalAlpha = alpha;
        int best = -INF;
        FastMove bestMove = moves.get(0);
        // A single legal reply is no real choice; do not spend depth on it.
        int childDepth = moves.size() == 1 && depth > 0 ? depth : depth - 1;
        boolean first = true;
        for (FastMove move : moves) {
            Position child = position.apply(move);
            int score = first
                    ? -negamax(child, childDepth, -beta, -alpha, ply + 1)
                    : principalVariation(child, childDepth, alpha, beta, ply + 1);
            first = false;
            if (aborted) {
                return 0;
            }
            if (score > best) {
                best = score;
                bestMove = move;
            }
            if (score > alpha) {
                alpha = score;
            }
            if (alpha >= beta) {
                rememberCutoff(move, depth, ply);
                break;
            }
        }

        if (depth > 0) {
            int flag = best <= originalAlpha ? UPPER : best >= beta ? LOWER : EXACT;
            store(slot, key, bestMove.key(), toTable(best, ply), depth, flag);
        }
        return best;
    }

    /**
     * Searches a non-first move with a null window around alpha, re-searching with the full window
     * only when it unexpectedly beats alpha. Returns the score from the parent's point of view.
     */
    private int principalVariation(Position child, int depth, int alpha, int beta, int ply) {
        int score = -negamax(child, depth, -alpha - 1, -alpha, ply);
        if (!aborted && score > alpha && score < beta) {
            score = -negamax(child, depth, -beta, -alpha, ply);
        }
        return score;
    }

    private void rememberCutoff(FastMove move, int depth, int ply) {
        if (move.isCapture() || depth <= 0) {
            return;
        }
        long key = move.key();
        if (killers[ply][0] != key) {
            killers[ply][1] = killers[ply][0];
            killers[ply][0] = key;
        }
        history[move.from() * Geometry.SQUARES + move.to()] += depth * depth;
    }

    private void orderMoves(List<FastMove> moves, int ply, long ttMove) {
        if (moves.size() < 2) {
            return;
        }
        moves.sort(Comparator.comparingInt((FastMove m) -> -orderScore(m, ply, ttMove)));
    }

    private int orderScore(FastMove move, int ply, long ttMove) {
        long key = move.key();
        if (key == ttMove) {
            return Integer.MAX_VALUE;
        }
        if (move.isCapture()) {
            return 1_000_000_000 + move.captureCount() * 1_000 + (move.crowns() ? 500 : 0);
        }
        if (move.crowns()) {
            return 900_000_000;
        }
        if (key == killers[ply][0]) {
            return 800_000_000;
        }
        if (key == killers[ply][1]) {
            return 700_000_000;
        }
        return Math.min(history[move.from() * Geometry.SQUARES + move.to()], 600_000_000);
    }

    private boolean isRepetition(long key, int ply) {
        for (int i = ply - 2; i >= 0; i -= 2) {
            if (lineHashes[i] == key) {
                return true;
            }
        }
        return false;
    }

    private void store(int slot, long key, long move, int score, int depth, int flag) {
        if (ttKeys[slot] == key && ttDepths[slot] > depth) {
            return;
        }
        ttKeys[slot] = key;
        ttMoves[slot] = move;
        ttScores[slot] = score;
        ttDepths[slot] = (byte) Math.min(depth, Byte.MAX_VALUE);
        ttFlags[slot] = (byte) flag;
    }

    /** Mate scores are stored relative to the node so they stay correct at other plies. */
    private static int toTable(int score, int ply) {
        if (score >= MATE_BOUND) {
            return score + ply;
        }
        return score <= -MATE_BOUND ? score - ply : score;
    }

    private static int fromTable(int score, int ply) {
        if (score >= MATE_BOUND) {
            return score - ply;
        }
        return score <= -MATE_BOUND ? score + ply : score;
    }

    static long hash(Position position) {
        long key = position.whiteToMove() ? 0L : ZOBRIST_BLACK_TO_MOVE;
        int kings = position.kings();
        for (int bits = position.white(); bits != 0; bits &= bits - 1) {
            int sq = Integer.numberOfTrailingZeros(bits);
            key ^= ZOBRIST[(kings >>> sq & 1) == 0 ? 0 : 1][sq];
        }
        for (int bits = position.black(); bits != 0; bits &= bits - 1) {
            int sq = Integer.numberOfTrailingZeros(bits);
            key ^= ZOBRIST[(kings >>> sq & 1) == 0 ? 2 : 3][sq];
        }
        return key;
    }
}
