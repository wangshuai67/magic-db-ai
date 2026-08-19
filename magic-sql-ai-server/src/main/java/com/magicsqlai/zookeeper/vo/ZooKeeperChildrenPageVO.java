package com.magicsqlai.zookeeper.vo;

import lombok.Data;

import java.util.List;

@Data
public class ZooKeeperChildrenPageVO {

    private String path;
    private List<ZooKeeperChildVO> children;
    private String nextContinuationToken;
    private boolean hasMore;
}
