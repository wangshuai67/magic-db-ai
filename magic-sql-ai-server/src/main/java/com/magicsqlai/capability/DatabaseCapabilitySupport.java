package com.magicsqlai.capability;

import java.util.Objects;

public record DatabaseCapabilitySupport(boolean supported, String reason) {

    public DatabaseCapabilitySupport {
        if (supported) {
            reason = null;
        } else if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("Unsupported capabilities require a reason");
        } else {
            reason = reason.trim();
        }
    }

    public static DatabaseCapabilitySupport enabled() {
        return new DatabaseCapabilitySupport(true, null);
    }

    public static DatabaseCapabilitySupport disabled(String reason) {
        return new DatabaseCapabilitySupport(false, Objects.requireNonNull(reason, "reason"));
    }
}
