package com.magicsqlai.service.impl;

import com.magicsqlai.mapper.BackupRecordMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;

class BackupTaskSqlParserTest {

    @TempDir
    Path tempDir;

    @Test
    void streamSqlStatementsKeepsQuotedSemicolonsAndSkipsLineComments() throws Exception {
        Path script = tempDir.resolve("restore.sql");
        Files.writeString(script, """
                -- generated backup
                INSERT INTO demo(name) VALUES ('alpha;beta'); -- trailing comment
                -- another comment
                UPDATE demo SET name = "gamma;delta" WHERE name = 'alpha;beta';
                """, StandardCharsets.UTF_8);

        BackupServiceImpl service = new BackupServiceImpl(
                mock(BackupRecordMapper.class),
                mock(DataSourceMapper.class),
                mock(DataSourcePasswordCrypto.class));
        List<String> statements = new ArrayList<>();
        AtomicInteger cancellationChecks = new AtomicInteger();

        Class<?> consumerType = nestedType("SqlStatementConsumer");
        Object consumer = Proxy.newProxyInstance(
                consumerType.getClassLoader(),
                new Class<?>[]{consumerType},
                (proxy, method, args) -> {
                    if ("accept".equals(method.getName())) {
                        statements.add((String) args[0]);
                    }
                    return null;
                });
        Class<?> cancellationType = nestedType("CancellationCheck");
        Object cancellation = Proxy.newProxyInstance(
                cancellationType.getClassLoader(),
                new Class<?>[]{cancellationType},
                (proxy, method, args) -> {
                    if ("check".equals(method.getName())) {
                        cancellationChecks.incrementAndGet();
                    }
                    return null;
                });

        Method parser = BackupServiceImpl.class.getDeclaredMethod(
                "streamSqlStatements", Path.class, boolean.class, consumerType, cancellationType);
        parser.setAccessible(true);
        parser.invoke(service, script, false, consumer, cancellation);

        assertEquals(List.of(
                "INSERT INTO demo(name) VALUES ('alpha;beta')",
                "UPDATE demo SET name = \"gamma;delta\" WHERE name = 'alpha;beta'"), statements);
        assertEquals(4, cancellationChecks.get());
    }

    private static Class<?> nestedType(String simpleName) {
        for (Class<?> type : BackupServiceImpl.class.getDeclaredClasses()) {
            if (simpleName.equals(type.getSimpleName())) {
                return type;
            }
        }
        throw new IllegalStateException("Missing nested type: " + simpleName);
    }
}