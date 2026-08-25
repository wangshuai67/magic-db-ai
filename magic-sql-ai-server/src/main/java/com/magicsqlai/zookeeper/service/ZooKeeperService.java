package com.magicsqlai.zookeeper.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperCreateNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperDeleteNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import com.magicsqlai.zookeeper.vo.ZooKeeperChildrenPageVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperNodeVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperUpdateResultVO;

public interface ZooKeeperService {

    boolean testConnection(Long dataSourceId);

    boolean testConnection(DataSourceDTO dataSource);

    ZooKeeperChildrenPageVO children(ZooKeeperChildrenRequest request);

    ZooKeeperNodeVO readNode(ZooKeeperNodeRequest request);

    void createNode(ZooKeeperCreateNodeRequest request);

    ZooKeeperUpdateResultVO updateNode(ZooKeeperUpdateNodeRequest request);

    void deleteNode(ZooKeeperDeleteNodeRequest request);
}
