package com.magicsqlai.config;

import com.magicsqlai.service.impl.DataExportServiceImpl;
import com.magicsqlai.service.impl.SqlSafetySettingsServiceImpl;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.ConfigurableListableBeanFactory;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import org.springframework.beans.factory.annotation.Autowired;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 验证桌面端全局懒加载策略：
 *  1. 全局 spring.main.lazy-initialization=true 生效（普通 Bean 懒加载）；
 *  2. 启动关键 Bean 通过 @Lazy(false) 保持饿汉初始化，启动即完成实例化。
 *
 * 通过 spring.main.lazy-initialization=true 直接开启，无需依赖 electron profile。
 */
@SpringBootTest(properties = "spring.main.lazy-initialization=true")
@ActiveProfiles("test")
class LazyInitializationStartupTest {

    @Autowired
    private ConfigurableApplicationContext context;

    private DefaultListableBeanFactory beanFactory() {
        ConfigurableListableBeanFactory bf = context.getBeanFactory();
        return (DefaultListableBeanFactory) bf;
    }

    private String beanNameOf(Class<?> type) {
        String[] names = context.getBeanNamesForType(type);
        assertThat(names).as("bean of type %s", type.getSimpleName()).hasSizeGreaterThanOrEqualTo(1);
        return names[0];
    }

    @Test
    void criticalBeansAreEagerlyInitializedAtStartup() {
        DefaultListableBeanFactory bf = beanFactory();

        for (Class<?> type : new Class<?>[]{
                LocalAuthSchemaInitializer.class,
                SqlSafetySettingsServiceImpl.class,
                DataExportServiceImpl.class,
                CacheConfig.DynamicDataSourceCacheBridge.class,
                com.magicsqlai.driver.registry.DriverRegistryService.class,
                DriverCatalogReconciler.class,
        }) {
            String name = beanNameOf(type);
            // @Lazy(false) 应反映为 BeanDefinition.isLazyInit()==false
            assertThat(bf.getBeanDefinition(name).isLazyInit())
                    .as("%s should be eager (@Lazy(false))", type.getSimpleName())
                    .isFalse();
            // 已经过启动实例化，存在于单例缓存中
            assertThat(bf.containsSingleton(name))
                    .as("%s should already be instantiated at startup", type.getSimpleName())
                    .isTrue();
        }
    }

    @Test
    void globalLazyInitializationIsActiveForOrdinaryBeans() {
        DefaultListableBeanFactory bf = beanFactory();
        // 找一个普通的、未标 @Lazy(false) 的业务 Bean，验证其被全局懒加载置为 lazy。
        String ddlExport = beanNameOf(com.magicsqlai.service.impl.DdlExportServiceImpl.class);
        assertThat(bf.getBeanDefinition(ddlExport).isLazyInit())
                .as("ordinary bean should be lazy under global lazy-initialization")
                .isTrue();
    }
}
