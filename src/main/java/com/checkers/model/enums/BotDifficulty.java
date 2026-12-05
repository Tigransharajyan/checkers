package com.checkers.model.enums;

/**
 * Bot strength: EASY (shallow look-ahead with beginner oversights), MEDIUM (four-ply search with
 * occasional small inaccuracies) and HARD (time-limited deep search). See BotService.
 */
public enum BotDifficulty {
    EASY,
    MEDIUM,
    HARD
}
