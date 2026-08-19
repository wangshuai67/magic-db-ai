package com.magicsqlai.zookeeper.vo;

import lombok.Data;
import org.apache.zookeeper.data.Stat;

@Data
public class ZooKeeperStatVO {

    private long czxid;
    private long mzxid;
    private long ctime;
    private long mtime;
    private int version;
    private int cversion;
    private int aversion;
    private long ephemeralOwner;
    private int dataLength;
    private int numChildren;
    private long pzxid;

    public static ZooKeeperStatVO from(Stat stat) {
        if (stat == null) {
            return null;
        }
        ZooKeeperStatVO value = new ZooKeeperStatVO();
        value.setCzxid(stat.getCzxid());
        value.setMzxid(stat.getMzxid());
        value.setCtime(stat.getCtime());
        value.setMtime(stat.getMtime());
        value.setVersion(stat.getVersion());
        value.setCversion(stat.getCversion());
        value.setAversion(stat.getAversion());
        value.setEphemeralOwner(stat.getEphemeralOwner());
        value.setDataLength(stat.getDataLength());
        value.setNumChildren(stat.getNumChildren());
        value.setPzxid(stat.getPzxid());
        return value;
    }
}
