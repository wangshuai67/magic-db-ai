package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record DriverRegistry(String schemaVersion, int revision, String minimumAppVersion,
                             List<RegistryRepository> repositories, List<RegistryDriver> drivers) {
}
