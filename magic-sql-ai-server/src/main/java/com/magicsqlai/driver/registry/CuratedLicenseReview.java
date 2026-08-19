package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.net.URI;
import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record CuratedLicenseReview(String spdx, String reviewStatus, boolean redistributable,
                                   List<String> evidence) {

    public CuratedLicenseReview {
        require(spdx != null && !spdx.isBlank(), "licenseReview spdx 不能为空");
        require(List.of("PENDING", "TECHNICALLY_REVIEWED", "APPROVED").contains(reviewStatus),
                "licenseReview reviewStatus 非法");
        // License metadata is provenance for this internal project, not a technical install gate.
        // Integrity eligibility is enforced by the exact closure, size, SHA-256, and source URL.
        evidence = evidence == null ? List.of() : List.copyOf(evidence);
        for (String value : evidence) {
            requireSecureHttpsUri(value);
        }
    }

    private static void requireSecureHttpsUri(String value) {
        final URI uri;
        try {
            uri = URI.create(value);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("licenseReview evidence URI 非法");
        }
        require("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && !uri.getHost().isBlank(),
                "licenseReview evidence 必须使用 HTTPS");
        require(uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null,
                "licenseReview evidence URI 不得包含凭据、查询或片段");
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message);
        }
    }
}
