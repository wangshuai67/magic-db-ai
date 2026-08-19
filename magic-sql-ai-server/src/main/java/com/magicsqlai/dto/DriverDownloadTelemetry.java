package com.magicsqlai.dto;

import java.util.List;
import java.util.Map;

public record DriverDownloadTelemetry(
        Long expectedBytes,
        Map<String, String> expectedSha256,
        Long transferredBytes,
        List<RepositoryAttempt> repositoryAttempts,
        String actualSource,
        Map<String, String> actualSha256,
        VerificationStatus verification,
        String message) {

    public DriverDownloadTelemetry {
        expectedSha256 = expectedSha256 == null ? null : Map.copyOf(expectedSha256);
        repositoryAttempts = repositoryAttempts == null ? List.of() : List.copyOf(repositoryAttempts);
        actualSha256 = actualSha256 == null ? null : Map.copyOf(actualSha256);
    }

    public enum VerificationStatus {
        IN_PROGRESS,
        PASSED,
        FAILED
    }

    public record RepositoryAttempt(
            String repositoryId,
            String origin,
            String category,
            Long transferredBytes,
            boolean success,
            String message) {
    }
}
