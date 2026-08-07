package com.magicsqlai.capability;

import com.magicsqlai.enums.DbTypeEnum;

import java.util.Objects;

public record DatabaseCapabilityDto(
        String databaseType,
        String displayName,
        boolean knownType,
        DbTypeEnum.SchemaStrategy schemaStrategy,
        DatabaseCapabilityDialectFamily dialectFamily,
        DatabaseCapabilityIdentifierQuote identifierQuote,
        DatabaseCapabilityIdentifierCase unquotedIdentifierCase,
        DatabaseCapabilityFeatures features
) {
    public DatabaseCapabilityDto {
        databaseType = requireText(databaseType, "databaseType");
        displayName = requireText(displayName, "displayName");
        Objects.requireNonNull(schemaStrategy, "schemaStrategy");
        Objects.requireNonNull(dialectFamily, "dialectFamily");
        Objects.requireNonNull(identifierQuote, "identifierQuote");
        Objects.requireNonNull(unquotedIdentifierCase, "unquotedIdentifierCase");
        Objects.requireNonNull(features, "features");
    }

    private static String requireText(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(field + " must not be blank");
        }
        return value.trim();
    }
}
