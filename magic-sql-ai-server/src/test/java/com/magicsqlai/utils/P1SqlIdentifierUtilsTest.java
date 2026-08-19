package com.magicsqlai.utils;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;

class P1SqlIdentifierUtilsTest {

    @Test
    void usesP1IdentifierContractsAndLeavesIotdbPathsUnquoted() {
        assertAll(
                () -> assertEquals("root.factory.device", SqlIdentifierUtils.quoteId("root.factory.device", "IOTDB")),
                () -> assertEquals("`temperature`", SqlIdentifierUtils.quoteId("temperature", "IOTDB")),
                () -> assertEquals("\"events\"", SqlIdentifierUtils.quoteId("events", "CLOUDBERRY")),
                () -> assertEquals("\"events\"", SqlIdentifierUtils.quoteId("events", "KWDB")),
                () -> assertEquals("\"events\"", SqlIdentifierUtils.quoteId("events", "QUESTDB")),
                () -> assertEquals("\"events\"", SqlIdentifierUtils.quoteId("events", "TRINO")),
                () -> assertEquals("`events`", SqlIdentifierUtils.quoteId("events", "SELECTDB")),
                () -> assertEquals("`events`", SqlIdentifierUtils.quoteId("events", "SPARK")),
                () -> assertEquals("`events`", SqlIdentifierUtils.quoteId("events", "MANTICORE"))
        );
    }
}
