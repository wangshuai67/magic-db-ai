package com.magicsqlai.service;

import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.dto.SqlHistoryQueryDTO;
import com.magicsqlai.vo.PageResult;
import com.magicsqlai.vo.ResultQueryCountVO;
import com.magicsqlai.vo.ResultQueryVO;
import com.magicsqlai.vo.SqlCancelResultVO;
import com.magicsqlai.vo.SqlCountResultVO;
import com.magicsqlai.vo.SqlHistoryVO;
import com.magicsqlai.vo.SqlResultVO;

import java.util.List;

public interface SqlExecutorService {

    SqlResultVO execute(SqlExecuteDTO dto);

    /**
     * 后台导入专用执行入口。
     *
     * <p>只允许服务端导入任务调用：导入能力由数据库能力清单的 {@code importData}
     * 控制，不能让 HTTP 客户端通过 DTO 参数绕过普通 {@code tableDataEdit} 门禁。
     */
    default SqlResultVO executeImport(SqlExecuteDTO dto) {
        return execute(dto);
    }

    SqlResultVO executeSelect(SqlExecuteDTO dto);

    /** 工作台数据库级结构化筛选/排序；不改变通用 SQL 执行契约。 */
    ResultQueryVO queryResultPage(ResultQueryDTO dto);

    /** 对同一结构化筛选独立统计总数，不阻塞首屏。 */
    ResultQueryCountVO countResultRows(ResultQueryDTO dto);

    /**
     * 单独统计一个查询的总行数。
     *
     * <p>从分页查询里拆出来独立成一个请求：大表上 {@code COUNT(*)} 常比取第一页慢一到两个
     * 数量级，绑在一起就等于让首屏为统计买单。拆开后第一页立即返回、总数后台补齐，
     * 统计还能用自己的 executionId 单独取消。
     *
     * <p>不写执行历史 —— 它是同一次查询的附属动作。
     */
    SqlCountResultVO countRows(SqlExecuteDTO dto);

    List<SqlHistoryVO> getHistory(Long dataSourceId, Integer limit);

    PageResult<SqlHistoryVO> searchHistory(SqlHistoryQueryDTO query);

    SqlResultVO explain(SqlExecuteDTO dto);

    /**
     * 取消一次正在执行的 SQL，对数据库真正发出 {@code Statement.cancel()}。
     *
     * <p>断开 HTTP 连接不会停止数据库侧的查询，必须显式取消才能释放连接、CPU 和锁。
     *
     * @param executionId 客户端在发起执行时生成的标识
     */
    SqlCancelResultVO cancelExecution(String executionId);
}
