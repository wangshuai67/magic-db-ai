package com.magicsqlai.zookeeper.vo;

import lombok.Data;

@Data
public class ZooKeeperNodeVO {

    private String path;
    private String encoding;
    private String payload;
    private ZooKeeperStatVO stat;
}
