package com.checkers.service;

import com.checkers.model.enums.BotDifficulty;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Level-versus-level matches proving the three difficulties are clearly ordered in strength.
 * HARD gets 40 ms per move here to keep the suite fast; on the site it gets the player's think time
 * (0.1 to 15 s, 1 s by default), which only widens its margin. Run bigger batches with {@code -Dbot.match.pairs=50}.
 */
class BotStrengthMatchTest {

    private static final int PAIRS = Integer.getInteger("bot.match.pairs", 6);
    private static final int HARD_BUDGET_MS = Integer.getInteger("bot.match.hardMs", 40);
    private static final int OPENING_PLIES = 2;
    private static final double CLEAR_MARGIN = 0.70;

    private final BotMatchRunner runner = new BotMatchRunner(HARD_BUDGET_MS, OPENING_PLIES);

    @Test
    void mediumClearlyBeatsEasy() {
        BotMatchRunner.Tally tally = runner.match(BotDifficulty.MEDIUM, BotDifficulty.EASY, PAIRS, 1);
        System.out.println("MEDIUM vs EASY: " + tally);
        assertThat(tally.score()).isGreaterThanOrEqualTo(CLEAR_MARGIN);
    }

    @Test
    void hardClearlyBeatsMedium() {
        BotMatchRunner.Tally tally = runner.match(BotDifficulty.HARD, BotDifficulty.MEDIUM, PAIRS, 2);
        System.out.println("HARD vs MEDIUM: " + tally);
        assertThat(tally.score()).isGreaterThanOrEqualTo(CLEAR_MARGIN);
    }
}
