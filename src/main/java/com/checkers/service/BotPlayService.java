package com.checkers.service;

import com.checkers.engine.Board;
import com.checkers.engine.EngineMove;
import com.checkers.model.enums.BotDifficulty;
import com.checkers.model.enums.GameMode;
import com.checkers.model.enums.GameStatus;
import com.checkers.model.enums.PieceColor;
import com.checkers.repository.GameRepository;
import com.checkers.websocket.GameEventPublisher;
import com.checkers.websocket.dto.GameEventMessage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.concurrent.Executor;

/**
 * Asynchronous bot-response wrapper. Waits the game's think time without holding a thread, chooses
 * the move on the bot pool outside any transaction, then lets GameService apply it only if the
 * position has not changed meanwhile.
 */
@Service
@Slf4j
public class BotPlayService {

    private final GameService gameService;
    private final GameRepository gameRepository;
    private final BotService botService;
    private final GameEventPublisher eventPublisher;
    private final ThreadPoolTaskScheduler taskScheduler;
    private final Executor botExecutor;

    public BotPlayService(GameService gameService,
                          GameRepository gameRepository,
                          BotService botService,
                          GameEventPublisher eventPublisher,
                          ThreadPoolTaskScheduler taskScheduler,
                          @Qualifier("botExecutor") Executor botExecutor) {
        this.gameService = gameService;
        this.gameRepository = gameRepository;
        this.botService = botService;
        this.eventPublisher = eventPublisher;
        this.taskScheduler = taskScheduler;
        this.botExecutor = botExecutor;
    }

    /**
     * Checks for a bot turn on a background thread and schedules the reply after the presentation
     * pause for the game's difficulty and think time.
     */
    @Async("botExecutor")
    public void scheduleBotMove(Long gameId) {
        try {
            var game = gameRepository.findById(gameId).orElse(null);
            if (game == null
                    || game.getMode() != GameMode.BOT
                    || game.getStatus() != GameStatus.IN_PROGRESS
                    || game.getCurrentTurn() != PieceColor.BLACK) {
                return;
            }
            BotDifficulty difficulty = game.getBotDifficulty() == null ? BotDifficulty.MEDIUM : game.getBotDifficulty();
            int thinkMs = BotService.thinkTimeMs(game.getBotThinkMs());
            String position = game.getBoardState();
            long delay = botService.thinkingDelayMs(difficulty, thinkMs);
            Runnable reply = () -> playMove(gameId, position, difficulty, thinkMs);
            taskScheduler.schedule(() -> botExecutor.execute(reply), Instant.now().plusMillis(delay));
        } catch (Exception ex) {
            log.warn("Bot move scheduling failed for game {}: {}", gameId, ex.getMessage());
        }
    }

    /**
     * Chooses the move for the snapshot position and publishes the resulting event when the game
     * accepted it.
     */
    private void playMove(Long gameId, String position, BotDifficulty difficulty, int thinkMs) {
        try {
            EngineMove move = botService.chooseMove(Board.fromJson(position), difficulty, thinkMs);
            if (move == null) {
                return;
            }
            GameEventMessage event = gameService.applyBotMoveIfNeeded(gameId, position, move.pathAlgebraic());
            if (event != null) {
                eventPublisher.publishToGame(gameId, event);
            }
        } catch (Exception ex) {
            log.warn("Bot move failed for game {}: {}", gameId, ex.getMessage());
        }
    }
}
