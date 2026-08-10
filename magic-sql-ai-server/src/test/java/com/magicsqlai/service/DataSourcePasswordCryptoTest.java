package com.magicsqlai.service;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class DataSourcePasswordCryptoTest {

    @Test
    void rejectsMissingOrBlankSecret() {
        assertThrows(IllegalStateException.class, () -> new DataSourcePasswordCrypto(null));
        assertThrows(IllegalStateException.class, () -> new DataSourcePasswordCrypto(""));
        assertThrows(IllegalStateException.class, () -> new DataSourcePasswordCrypto("   "));
    }

    @Test
    void encryptsAndDecryptsWithExplicitSecret() {
        DataSourcePasswordCrypto crypto = new DataSourcePasswordCrypto("example-test-datasource-secret");
        crypto.init();

        String encrypted = crypto.encryptIfPresent("example-password");

        assertNotEquals("example-password", encrypted);
        assertEquals("example-password", crypto.decryptIfPresent(encrypted));
    }
}
