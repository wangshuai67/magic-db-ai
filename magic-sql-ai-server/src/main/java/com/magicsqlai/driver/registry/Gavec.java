package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import org.eclipse.aether.artifact.Artifact;
import org.eclipse.aether.artifact.DefaultArtifact;

import java.util.Locale;

@JsonIgnoreProperties(ignoreUnknown = true)
public record Gavec(String groupId, String artifactId, String version, String extension, String classifier) {

    public Gavec {
        extension = extension == null || extension.isBlank() ? "jar" : extension;
        classifier = classifier == null ? "" : classifier;
    }

    public static Gavec parse(String coordinates) {
        String[] parts = coordinates == null ? new String[0] : coordinates.trim().split(":", -1);
        if (parts.length == 3) {
            return new Gavec(parts[0], parts[1], parts[2], "jar", "");
        }
        if (parts.length == 4) {
            return new Gavec(parts[0], parts[1], parts[3], parts[2], "");
        }
        if (parts.length == 5) {
            return new Gavec(parts[0], parts[1], parts[4], parts[2], parts[3]);
        }
        throw new IllegalArgumentException("Maven 坐标格式应为 groupId:artifactId:version 或 groupId:artifactId:extension[:classifier]:version");
    }

    public static Gavec from(Artifact artifact) {
        return new Gavec(artifact.getGroupId(), artifact.getArtifactId(), artifact.getVersion(),
                artifact.getExtension(), artifact.getClassifier());
    }

    public Artifact toArtifact() {
        return new DefaultArtifact(groupId, artifactId, classifier, extension, version);
    }

    public String canonical() {
        return groupId + ":" + artifactId + ":" + extension + ":" + classifier + ":" + version;
    }

    public String normalizedKey() {
        return canonical().toLowerCase(Locale.ROOT);
    }

    public String rootCoordinates() {
        if ("jar".equals(extension) && classifier.isBlank()) {
            return groupId + ":" + artifactId + ":" + version;
        }
        return groupId + ":" + artifactId + ":" + extension + ":" + classifier + ":" + version;
    }
}
