package com.magicsqlai.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.magicsqlai.entity.DataSource;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface DataSourceMapper extends BaseMapper<DataSource> {

    @Select("SELECT * FROM data_source WHERE deleted = 0 AND driver_key = #{driverKey}")
    List<DataSource> selectByDriverKey(@Param("driverKey") String driverKey);

    @Update("""
            UPDATE data_source
            SET driver_key = #{driverKey}
            WHERE deleted = 0
              AND (driver_key IS NULL OR TRIM(driver_key) = '')
              AND UPPER(REPLACE(db_type, '-', '_')) = #{dbType}
            """)
    int backfillLegacyDriverKey(@Param("driverKey") String driverKey,
                                @Param("dbType") String dbType);

    @Update("""
            UPDATE data_source
            SET db_type = 'MONGODB_NATIVE',
                url = NULL,
                driver_class = NULL,
                driver_key = NULL
            WHERE deleted = 0
              AND UPPER(REPLACE(REPLACE(TRIM(db_type), '-', '_'), ' ', '_'))
                  IN ('MONGODB', 'MONGODB_NATIVE', 'MONGODBNATIVE')
              AND (TRIM(db_type) <> 'MONGODB_NATIVE'
                   OR url IS NOT NULL
                   OR driver_class IS NOT NULL
                   OR driver_key IS NOT NULL)
            """)
    int migrateLegacyMongoDbNativeDataSources();

    @Update("""
            UPDATE data_source
            SET driver_class = 'com.gbasedbt.jdbc.Driver'
            WHERE deleted = 0
              AND UPPER(REPLACE(db_type, '-', '_')) = 'GBASE8S'
              AND driver_class = 'com.informix.jdbc.IfxDriver'
            """)
    int migrateLegacyGbase8sDriverClass();

    @Update("""
            UPDATE data_source
            SET driver_class = 'com.google.cloud.bigquery.jdbc.BigQueryDriver'
            WHERE deleted = 0
              AND UPPER(REPLACE(db_type, '-', '_')) = 'BIGQUERY'
              AND driver_class = 'com.simba.googlebigquery.jdbc.Driver'
            """)
    int migrateLegacyBigQueryDriverClass();

    @Update("""
            UPDATE data_source
            SET url = 'jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=test;OAuthType=3'
            WHERE deleted = 0
              AND UPPER(REPLACE(db_type, '-', '_')) = 'BIGQUERY'
              AND url = 'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=test'
            """)
    int migrateLegacyBigQueryUrl();
}
