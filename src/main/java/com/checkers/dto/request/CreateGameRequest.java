package com.checkers.dto.request;

import com.checkers.model.enums.BotDifficulty;
import com.checkers.model.enums.GameMode;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Incoming game-creation DTO containing mode, bot difficulty and bot think time. GameService requires difficulty
 * for bot mode; Lombok generates accessors.
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CreateGameRequest {

    @NotNull
    private GameMode mode;

    /** Difficulty used when mode is BOT. */
    private BotDifficulty botDifficulty;

    /**
     * How long the bot thinks per move in BOT mode, in milliseconds; null means the default. Values
     * below the engine minimum are raised to it; anything outside 0..15000 is rejected.
     */
    @Min(0)
    @Max(15_000)
    private Integer botThinkMs;
}
