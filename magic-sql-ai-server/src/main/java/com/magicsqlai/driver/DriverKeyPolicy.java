package com.magicsqlai.driver;

import java.util.Locale;

public final class DriverKeyPolicy {

    private DriverKeyPolicy() {
    }

    public static boolean isApplicationClasspathOnly(String driverKey) {
        return "h2".equals(driverKey == null
                ? ""
                : driverKey.trim().toLowerCase(Locale.ROOT).replace('_', '-'));
    }
}
