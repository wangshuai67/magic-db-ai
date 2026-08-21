package com.magicsqlai.controller;

import com.magicsqlai.service.MySqlPartitionMetadataService;
import com.magicsqlai.vo.mysql.MySqlPartitionVO;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

class MySqlPartitionControllerTest {

    @Test
    void getPartitionsDelegatesToMetadataService() throws Exception {
        MySqlPartitionMetadataService service = mock(MySqlPartitionMetadataService.class);
        MySqlPartitionController controller = new MySqlPartitionController(service);
        List<MySqlPartitionVO> expected = List.of(new MySqlPartitionVO());
        when(service.getPartitions(1L, "app", "orders")).thenReturn(expected);

        var result = controller.getPartitions(1L, "app", "orders");

        assertEquals(200, result.getCode());
        assertEquals(expected, result.getData());
        verify(service).getPartitions(1L, "app", "orders");
    }
}
