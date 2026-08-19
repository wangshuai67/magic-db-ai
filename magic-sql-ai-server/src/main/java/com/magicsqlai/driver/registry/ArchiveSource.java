package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.nio.file.InvalidPathException;
import java.nio.file.Path;

@JsonIgnoreProperties(ignoreUnknown = true)
public record ArchiveSource(String url, long size, String sha256, ArchiveFormat format, String memberPath) {

    public ArchiveSource {
        LockedArtifact.validateSecureHttpsUrl(url, "archiveSource url");
        require(size > 0, "archiveSource size 必须大于 0");
        require(sha256 != null && sha256.matches("[0-9a-f]{64}"), "archiveSource sha256 非法");
        require(format == ArchiveFormat.TAR_ZSTD, "archiveSource format 仅支持 TAR_ZSTD");
        validateMemberPath(memberPath);
    }

    private static void validateMemberPath(String value) {
        require(value != null && !value.isBlank(), "archiveSource memberPath 不能为空");
        require(!value.startsWith("/") && !value.startsWith("\\") && !value.contains("\\")
                        && !value.endsWith("/") && !value.contains("//"),
                "archiveSource memberPath 必须是安全的 archive 相对文件路径");
        try {
            Path path = Path.of(value);
            require(!path.isAbsolute() && path.normalize().toString().replace('\\', '/').equals(value)
                            && path.getNameCount() > 0,
                    "archiveSource memberPath 必须是规范化 archive 相对文件路径");
            for (Path segment : path) {
                require(!".".equals(segment.toString()) && !"..".equals(segment.toString()),
                        "archiveSource memberPath 不得包含路径穿越");
            }
        } catch (InvalidPathException e) {
            throw new IllegalArgumentException("archiveSource memberPath 非法", e);
        }
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message);
        }
    }
}
