package com.magicsqlai.capability;

import java.util.List;

public record DatabaseCapabilityFeatures(
        DatabaseCapabilitySupport tableDataEdit,
        DatabaseCapabilitySupport ddl,
        DatabaseCapabilitySupport explain,
        DatabaseCapabilitySupport routineExecution,
        DatabaseCapabilitySupport importData,
        DatabaseCapabilitySupport exportData,
        DatabaseCapabilitySupport systemSchemas,
        DatabaseCapabilitySupport crossDatabase,
        DatabaseCapabilitySupport transactions,
        DatabaseCapabilitySupport cancelQuery
) {
    public DatabaseCapabilityFeatures {
        List.of(
                tableDataEdit,
                ddl,
                explain,
                routineExecution,
                importData,
                exportData,
                systemSchemas,
                crossDatabase,
                transactions,
                cancelQuery
        );
    }

    public List<DatabaseCapabilitySupport> values() {
        return List.of(
                tableDataEdit,
                ddl,
                explain,
                routineExecution,
                importData,
                exportData,
                systemSchemas,
                crossDatabase,
                transactions,
                cancelQuery
        );
    }
}
