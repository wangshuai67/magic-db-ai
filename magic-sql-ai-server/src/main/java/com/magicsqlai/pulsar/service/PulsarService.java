package com.magicsqlai.pulsar.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.pulsar.dto.*;
import com.magicsqlai.pulsar.vo.*;

public interface PulsarService {

    boolean testConnection(Long dataSourceId);

    boolean testConnection(DataSourceDTO dataSource);

    PulsarClustersVO clusters(Long dataSourceId);

    PulsarTenantsVO tenants(Long dataSourceId);

    PulsarNamespacesVO namespaces(PulsarBaseRequest request, String tenant);

    PulsarTopicsVO topics(PulsarTopicsRequest request);

    void createTopic(PulsarTopicCreateRequest request);

    void deleteTopic(PulsarTopicDeleteRequest request);
}
