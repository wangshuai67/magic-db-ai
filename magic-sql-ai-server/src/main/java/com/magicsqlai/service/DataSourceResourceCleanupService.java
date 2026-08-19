package com.magicsqlai.service;

import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

public interface DataSourceResourceCleanupService {

    void cleanup(Long dataSourceId);

    /**
     * Retire resources only after the data-source mutation commits. Closing them before the write
     * allows an in-flight request to repopulate a client from the old row and keep it indefinitely.
     */
    default void cleanupAfterCommit(Long dataSourceId) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            cleanup(dataSourceId);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                cleanup(dataSourceId);
            }
        });
    }
}
