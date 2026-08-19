package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public record RegistryRepository(String id, int order, String url, String urlEnvironmentVariable,
                                 boolean anonymousReadOnly, String publishCredentials) {

    public RegistryRepository(String id, int order, String url, String urlEnvironmentVariable,
                              boolean anonymousReadOnly) {
        this(id, order, url, urlEnvironmentVariable, anonymousReadOnly, null);
    }
}
