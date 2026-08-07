package com.magicsqlai.service;

import com.magicsqlai.entity.Plugin;
import com.magicsqlai.vo.PluginMarketItemVO;
import com.magicsqlai.vo.PluginToolVO;

import java.util.List;

public interface PluginService {
    Plugin install(Plugin plugin);
    Plugin installFromMarket(String pluginKey);
    Plugin updatePlugin(Plugin plugin);
    List<Plugin> listByCategory(String category);
    List<Plugin> listAll();
    List<PluginMarketItemVO> listMarket();
    List<PluginToolVO> listInstalledTools();
    Plugin getByKey(String pluginKey);
    void uninstall(Long id);
    void toggleStatus(Long id, String status);
}
