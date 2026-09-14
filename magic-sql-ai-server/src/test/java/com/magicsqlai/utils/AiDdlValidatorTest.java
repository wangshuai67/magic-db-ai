package com.magicsqlai.utils;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class AiDdlValidatorTest {

    @Test
    void acceptsCompleteCreateTableWithStringParentheses() {
        assertTrue(AiDdlValidator.isCompleteCreateTable(
                "CREATE TABLE users (id INT, note VARCHAR(20) DEFAULT 'a)');"));
    }

    @Test
    void rejectsMissingClosingParenthesis() {
        assertFalse(AiDdlValidator.isCompleteCreateTable("CREATE TABLE users (id INT, name VARCHAR(20)"));
    }

    @Test
    void rejectsUnclosedQuotedIdentifier() {
        assertFalse(AiDdlValidator.isCompleteCreateTable("CREATE TABLE `users (id INT)"));
    }

    @Test
    void acceptsMultipleCreateTables() {
        assertTrue(AiDdlValidator.isCompleteCreateTable(
                "CREATE TABLE a (id INT); CREATE TABLE b (id INT);"));
    }

    @Test
    void requiresCreateTable() {
        assertFalse(AiDdlValidator.isCompleteCreateTable("SELECT 1"));
        assertThrows(IllegalArgumentException.class,
                () -> AiDdlValidator.requireCompleteCreateTable("CREATE TABLE broken (id INT"));
    }
}
