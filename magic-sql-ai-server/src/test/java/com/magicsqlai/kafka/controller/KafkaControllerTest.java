package com.magicsqlai.kafka.controller;

import com.magicsqlai.kafka.service.KafkaService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class KafkaControllerTest {

    @Test
    void consumeDelegatesQueryParametersAndStartsSseResponse() throws Exception {
        KafkaService service = mock(KafkaService.class);
        SseEmitter emitter = new SseEmitter(0L);
        when(service.streamConsume(7L, "orders.v1", "timestamp:1720000000000", 2, 123))
                .thenReturn(emitter);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new KafkaController(service)).build();

        mvc.perform(get("/api/kafka/consume")
                        .param("dataSourceId", "7")
                        .param("topicName", "orders.v1")
                        .param("from", "timestamp:1720000000000")
                        .param("partition", "2")
                        .param("limit", "123")
                        .accept(MediaType.TEXT_EVENT_STREAM))
                .andExpect(status().isOk())
                .andExpect(request().asyncStarted());

        verify(service).streamConsume(7L, "orders.v1", "timestamp:1720000000000", 2, 123);
        emitter.complete();
    }

    @Test
    void consumeUsesLatestAndFiveHundredDefaults() throws Exception {
        KafkaService service = mock(KafkaService.class);
        SseEmitter emitter = new SseEmitter(0L);
        when(service.streamConsume(8L, "events", "latest", null, 500)).thenReturn(emitter);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new KafkaController(service)).build();

        mvc.perform(get("/api/kafka/consume")
                        .param("dataSourceId", "8")
                        .param("topicName", "events")
                        .accept(MediaType.TEXT_EVENT_STREAM))
                .andExpect(status().isOk())
                .andExpect(request().asyncStarted());

        verify(service).streamConsume(8L, "events", "latest", null, 500);
        emitter.complete();
    }
}
