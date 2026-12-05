package com.checkers.controller;

import com.checkers.model.entity.User;
import com.checkers.repository.UserRepository;
import com.checkers.security.jwt.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * The bot think time chosen on /play travels through POST /api/games, is clamped to the engine's
 * range, stored on the game and returned with it; malformed values are rejected.
 */
@SpringBootTest(properties = {"spring.jpa.show-sql=false", "logging.level.com.checkers=INFO"})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Transactional
class BotThinkTimeApiTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    JwtService jwt;
    @Autowired
    UserRepository users;

    private String bearer;

    @BeforeEach
    void signIn() {
        User user = users.save(User.builder().username("think_" + System.nanoTime()).guest(true).build());
        bearer = "Bearer " + jwt.createAccessToken(user);
    }

    @Test
    void chosenThinkTimeIsStoredAndReturnedWithTheGame() throws Exception {
        String body = createBot("{\"mode\":\"BOT\",\"botDifficulty\":\"HARD\",\"botThinkMs\":5000}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.botThinkMs").value(5000))
                .andReturn().getResponse().getContentAsString();
        String id = body.replaceAll("^\\{\"id\":(\\d+).*", "$1");

        mvc.perform(get("/api/games/" + id).header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.botThinkMs").value(5000));
    }

    @Test
    void missingThinkTimeUsesTheDefault() throws Exception {
        createBot("{\"mode\":\"BOT\",\"botDifficulty\":\"EASY\"}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.botThinkMs").value(1000));
    }

    @Test
    void thinkTimeBelowTheEngineMinimumIsRaisedToIt() throws Exception {
        createBot("{\"mode\":\"BOT\",\"botDifficulty\":\"MEDIUM\",\"botThinkMs\":0}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.botThinkMs").value(100));
    }

    @Test
    void fifteenSecondsIsAccepted() throws Exception {
        createBot("{\"mode\":\"BOT\",\"botDifficulty\":\"HARD\",\"botThinkMs\":15000}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.botThinkMs").value(15000));
    }

    @ParameterizedTest
    @ValueSource(strings = {"15001", "-1", "600000", "\"abc\"", "[1]", "{}"})
    void malformedOrOutOfRangeThinkTimeIsRejected(String value) throws Exception {
        createBot("{\"mode\":\"BOT\",\"botDifficulty\":\"HARD\",\"botThinkMs\":" + value + "}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errorCode").value("VALIDATION_FAILED"));
    }

    private ResultActions createBot(String json) throws Exception {
        return mvc.perform(post("/api/games").header(HttpHeaders.AUTHORIZATION, bearer)
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }
}
