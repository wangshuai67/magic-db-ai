package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.net.URI;

@JsonIgnoreProperties(ignoreUnknown = true)
public record LockedArtifact(Gavec gavec, long size, String sha256, String canonicalSource,
                             CuratedLicenseReview licenseReview, ArtifactSourceType sourceType,
                             ArchiveSource archiveSource) {

    public LockedArtifact(Gavec gavec, long size, String sha256, String canonicalSource,
                          CuratedLicenseReview licenseReview) {
        this(gavec, size, sha256, canonicalSource, licenseReview, null, null);
    }

    public LockedArtifact(Gavec gavec, long size, String sha256, String canonicalSource,
                          CuratedLicenseReview licenseReview, ArtifactSourceType sourceType) {
        this(gavec, size, sha256, canonicalSource, licenseReview, sourceType, null);
    }

    public LockedArtifact {
        require(gavec != null, "lockedArtifact GAVEC 不能为空");
        require(size > 0, "lockedArtifact size 必须大于 0: " + gavec.canonical());
        require(sha256 != null && sha256.matches("[0-9a-f]{64}"),
                "lockedArtifact sha256 非法: " + gavec.canonical());
        ArtifactSourceType effectiveSourceType = effectiveSourceType(sourceType);
        validateCanonicalSource(gavec, canonicalSource, effectiveSourceType);
        if (archiveSource != null) {
            require(effectiveSourceType == ArtifactSourceType.VENDOR_DIRECT,
                    "archiveSource 仅允许用于 VENDOR_DIRECT: " + gavec.canonical());
            require(canonicalSource.equals(archiveSource.url()),
                    "archiveSource url 必须等于 canonicalSource: " + gavec.canonical());
        }
        require(licenseReview != null, "lockedArtifact licenseReview 不能为空: " + gavec.canonical());
    }

    public ArtifactSourceType effectiveSourceType() {
        return effectiveSourceType(sourceType);
    }

    private static ArtifactSourceType effectiveSourceType(ArtifactSourceType sourceType) {
        return sourceType == null ? ArtifactSourceType.MAVEN_CENTRAL : sourceType;
    }

    private static void validateCanonicalSource(Gavec gavec, String value, ArtifactSourceType sourceType) {
        URI uri = validateSecureHttpsUrl(value, "lockedArtifact canonicalSource");

        if (sourceType == ArtifactSourceType.VENDOR_DIRECT) {
            require(gavec.groupId().startsWith("com.magicsqlai.curated.vendor."),
                    "VENDOR_DIRECT 必须使用内部 synthetic GAVEC: " + gavec.canonical());
            return;
        }

        require("repo.maven.apache.org".equalsIgnoreCase(uri.getHost()),
                "MAVEN_CENTRAL canonicalSource 必须来自 Maven Central: " + gavec.canonical());
        require(expectedCanonicalPath(gavec).equals(uri.getRawPath()),
                "lockedArtifact canonicalSource 路径与 GAVEC 不匹配: " + gavec.canonical());
    }

    static URI validateSecureHttpsUrl(String value, String label) {
        final URI uri;
        try {
            uri = URI.create(value);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException(label + " URI 非法");
        }
        require("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && !uri.getHost().isBlank(),
                label + " 必须使用 HTTPS");
        require(uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null,
                label + " 不得包含凭据、查询或片段");
        return uri;
    }

    private static String expectedCanonicalPath(Gavec gavec) {
        String classifier = gavec.classifier().isBlank() ? "" : "-" + gavec.classifier();
        String filename = gavec.artifactId() + "-" + gavec.version() + classifier + "." + gavec.extension();
        return "/maven2/" + gavec.groupId().replace('.', '/') + "/" + gavec.artifactId() + "/"
                + gavec.version() + "/" + filename;
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message);
        }
    }
}
