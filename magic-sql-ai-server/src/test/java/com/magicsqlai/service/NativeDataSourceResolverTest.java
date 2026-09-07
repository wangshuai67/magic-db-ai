package com.magicsqlai.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class NativeDataSourceResolverTest {

    private final DataSourceMapper mapper = mock(DataSourceMapper.class);
    private final DataSourcePasswordCrypto crypto = new DataSourcePasswordCrypto("native-resolver-test-secret");
    private NativeDataSourceResolver resolver;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.invokeMethod(crypto, "init");
        resolver = new NativeDataSourceResolver(mapper, crypto, new ObjectMapper());
    }

    @Test
    void savedConfigurationIsDetachedAndPrimaryPasswordIsDecrypted() {
        DataSource stored = stored(7L, "Kafka");
        stored.setPassword(crypto.encryptIfPresent("secret-value"));
        when(mapper.selectById(7L)).thenReturn(stored);

        DataSource resolved = resolver.resolveSaved(7L, DbTypeEnum.KAFKA);

        assertNotSame(stored, resolved);
        assertEquals("secret-value", resolved.getPassword());
        assertEquals(stored.getPassword(), mapper.selectById(7L).getPassword());
    }

    @Test
    void editedSavedFormOverlaysNonSecretFieldsAndBlankPasswordReusesStoredSecret() {
        DataSource stored = stored(8L, "Kafka");
        stored.setHost("old-host");
        stored.setPassword(crypto.encryptIfPresent("stored-secret"));
        when(mapper.selectById(8L)).thenReturn(stored);
        DataSourceDTO edited = new DataSourceDTO();
        edited.setId(8L);
        edited.setName("edited");
        edited.setDbType("KAFKA");
        edited.setHost("new-host");
        edited.setPort(19092);
        edited.setPassword("");
        edited.setProperties("{\"bootstrapServers\":\"new-host:19092\"}");

        DataSource resolved = resolver.resolve(edited, DbTypeEnum.KAFKA);

        assertEquals("new-host", resolved.getHost());
        assertEquals(19092, resolved.getPort());
        assertEquals("stored-secret", resolved.getPassword());
        assertEquals("{\"bootstrapServers\":\"new-host:19092\"}", resolved.getProperties());
    }

    @Test
    void unsavedFormRemainsTransientAndRejectsWrongExpectedType() {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("redis");
        dto.setDbType("REDIS");
        dto.setHost("localhost");
        dto.setPassword("plain-secret");

        DataSource resolved = resolver.resolve(dto, DbTypeEnum.REDIS);
        assertEquals("plain-secret", resolved.getPassword());
        assertThrows(BusinessException.class, () -> resolver.resolve(dto, DbTypeEnum.KAFKA));
        assertThrows(IllegalArgumentException.class, () -> resolver.resolve(dto, DbTypeEnum.MYSQL));
    }

    @Test
    void rejectsNestedPlaintextSecretsButAllowsNonSecretTlsPolicy() {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("kafka");
        dto.setDbType("KAFKA");
        dto.setProperties("{\"tlsSkipVerify\":true,\"client\":{\"requestTimeoutMs\":1000}}");
        resolver.resolve(dto, DbTypeEnum.KAFKA);

        dto.setProperties("{\"client\":{\"accessToken\":\"plain-secret\"}}");
        BusinessException error = assertThrows(BusinessException.class,
                () -> resolver.resolve(dto, DbTypeEnum.KAFKA));
        assertTrue(error.getMessage().contains("properties.client.accessToken"));
    }

    @Test
    void malformedPropertiesFailsClosedForNativeConnections() {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("redis");
        dto.setDbType("REDIS");
        dto.setProperties("not-json");
        assertThrows(BusinessException.class, () -> resolver.resolve(dto, DbTypeEnum.REDIS));
    }

    @Test
    void missingOrDeletedSavedConfigurationFailsClosed() {
        when(mapper.selectById(9L)).thenReturn(null);
        assertThrows(BusinessException.class, () -> resolver.resolveSaved(9L, DbTypeEnum.KAFKA));

        DataSource deleted = stored(10L, "Kafka");
        deleted.setDeleted(1);
        when(mapper.selectById(10L)).thenReturn(deleted);
        assertThrows(BusinessException.class, () -> resolver.resolveSaved(10L, DbTypeEnum.KAFKA));
    }

    @Test
    void acceptsEveryPersistedMongoAliasForNativeResolution() {
        String[] aliases = {"MONGODB", "MongoDB", "MongoDB Native", "MONGODB_NATIVE"};
        for (int index = 0; index < aliases.length; index++) {
            long id = 20L + index;
            when(mapper.selectById(id)).thenReturn(stored(id, aliases[index]));

            DataSource resolved = resolver.resolveSaved(id, DbTypeEnum.MONGODB_NATIVE);

            assertEquals(aliases[index], resolved.getDbType());
        }
    }

    private DataSource stored(Long id, String dbType) {
        DataSource dataSource = new DataSource();
        dataSource.setId(id);
        dataSource.setName("saved");
        dataSource.setDbType(dbType);
        dataSource.setDeleted(0);
        return dataSource;
    }
}
