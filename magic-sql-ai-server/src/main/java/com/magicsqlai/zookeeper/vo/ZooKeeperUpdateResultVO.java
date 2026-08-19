package com.magicsqlai.zookeeper.vo;

import lombok.Data;

@Data
public class ZooKeeperUpdateResultVO {

    private String path;
    private ZooKeeperStatVO stat;
}
