package browser

import (
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// ProxyDAO 代理列表持久化接口
type ProxyDAO interface {
	List() ([]Proxy, error)
	ReplaceAll(proxies []Proxy) error
	ListByGroup(groupName string) ([]Proxy, error)
	ListGroups() ([]string, error)
	Upsert(proxy Proxy) error
	Delete(proxyId string) error
	DeleteAll() error
	UpdateSpeedResult(proxyId string, ok bool, latencyMs int64, testedAt string) error
	UpdateIPHealthResult(proxyId string, healthJSON string) error
}

// SQLiteProxyDAO 基于 SQLite 的 ProxyDAO 实现
type SQLiteProxyDAO struct {
	db *sql.DB
}

// NewSQLiteProxyDAO 创建 SQLiteProxyDAO
func NewSQLiteProxyDAO(db *sql.DB) *SQLiteProxyDAO {
	return &SQLiteProxyDAO{db: db}
}

// List 查询所有代理，按 sort_order 升序
func (d *SQLiteProxyDAO) List() ([]Proxy, error) {
	rows, err := d.db.Query(`
		SELECT proxy_id, proxy_name, proxy_config, COALESCE(preferred_kernel, ''), dns_servers, COALESCE(group_name, ''),
		       COALESCE(source_id, ''), COALESCE(source_url, ''), COALESCE(source_name_prefix, ''),
		       COALESCE(source_auto_refresh, 0), COALESCE(source_refresh_interval_m, 0), COALESCE(source_last_refresh_at, ''),
		       COALESCE(source_fetch_proxy_id, ''), COALESCE(source_last_refresh_error, ''),
		       COALESCE(source_missing, 0), COALESCE(source_missing_since, ''),
		       COALESCE(last_latency_ms, -1), COALESCE(last_test_ok, 0), COALESCE(last_tested_at, ''),
		       COALESCE(last_test_engine, ''), COALESCE(last_test_connector_type, ''), COALESCE(last_test_fingerprint, ''),
		       COALESCE(last_ip_health_json, ''),
		       sort_order
		FROM browser_proxies ORDER BY sort_order ASC, created_at ASC`)
	if err != nil {
		return nil, fmt.Errorf("查询代理列表失败: %w", err)
	}
	defer rows.Close()
	return scanProxies(rows)
}

// ListByGroup 按分组名称查询代理
func (d *SQLiteProxyDAO) ListByGroup(groupName string) ([]Proxy, error) {
	rows, err := d.db.Query(`
		SELECT proxy_id, proxy_name, proxy_config, COALESCE(preferred_kernel, ''), dns_servers, COALESCE(group_name, ''),
		       COALESCE(source_id, ''), COALESCE(source_url, ''), COALESCE(source_name_prefix, ''),
		       COALESCE(source_auto_refresh, 0), COALESCE(source_refresh_interval_m, 0), COALESCE(source_last_refresh_at, ''),
		       COALESCE(source_fetch_proxy_id, ''), COALESCE(source_last_refresh_error, ''),
		       COALESCE(source_missing, 0), COALESCE(source_missing_since, ''),
		       COALESCE(last_latency_ms, -1), COALESCE(last_test_ok, 0), COALESCE(last_tested_at, ''),
		       COALESCE(last_test_engine, ''), COALESCE(last_test_connector_type, ''), COALESCE(last_test_fingerprint, ''),
		       COALESCE(last_ip_health_json, ''),
		       sort_order
		FROM browser_proxies WHERE group_name = ?
		ORDER BY sort_order ASC, created_at ASC`, groupName)
	if err != nil {
		return nil, fmt.Errorf("按分组查询代理失败: %w", err)
	}
	defer rows.Close()
	return scanProxies(rows)
}

// ListGroups 获取所有非空分组名称（去重）
func (d *SQLiteProxyDAO) ListGroups() ([]string, error) {
	rows, err := d.db.Query(`
		SELECT DISTINCT group_name FROM browser_proxies
		WHERE group_name != '' ORDER BY group_name ASC`)
	if err != nil {
		return nil, fmt.Errorf("查询代理分组失败: %w", err)
	}
	defer rows.Close()

	var groups []string
	for rows.Next() {
		var g string
		if err := rows.Scan(&g); err != nil {
			return nil, err
		}
		groups = append(groups, g)
	}
	return groups, rows.Err()
}

// Upsert 新增或更新代理
func (d *SQLiteProxyDAO) Upsert(proxy Proxy) error {
	if err := upsertProxy(d.db, proxy); err != nil {
		return err
	}
	return nil
}

type proxySQLExecutor interface {
	Exec(query string, args ...any) (sql.Result, error)
}

// ProxySpeedProvenanceUpdate 描述单条测速结果批量落库参数。
type ProxySpeedProvenanceUpdate struct {
	ProxyId       string
	Ok            bool
	LatencyMs     int64
	TestedAt      string
	Engine        string
	ConnectorType string
	Fingerprint   string
}

const upsertProxySQL = `
	INSERT INTO browser_proxies (
	  proxy_id, proxy_name, proxy_config, preferred_kernel, dns_servers, group_name,
	  source_id, source_url, source_name_prefix, source_auto_refresh, source_refresh_interval_m, source_last_refresh_at,
	  source_fetch_proxy_id, source_last_refresh_error,
	  source_missing, source_missing_since,
	  sort_order, created_at
	)
	VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	ON CONFLICT(proxy_id) DO UPDATE SET
	  proxy_name   = excluded.proxy_name,
	  proxy_config = excluded.proxy_config,
	  preferred_kernel = excluded.preferred_kernel,
	  dns_servers  = excluded.dns_servers,
	  group_name   = excluded.group_name,
	  source_id    = excluded.source_id,
	  source_url   = excluded.source_url,
	  source_name_prefix = excluded.source_name_prefix,
	  source_auto_refresh = excluded.source_auto_refresh,
	  source_refresh_interval_m = excluded.source_refresh_interval_m,
	  source_last_refresh_at = excluded.source_last_refresh_at,
	  source_fetch_proxy_id = excluded.source_fetch_proxy_id,
	  source_last_refresh_error = excluded.source_last_refresh_error,
	  source_missing = excluded.source_missing,
	  source_missing_since = excluded.source_missing_since,
	  sort_order   = excluded.sort_order,
	  last_latency_ms = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN -1 ELSE browser_proxies.last_latency_ms END,
	  last_test_ok = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN 0 ELSE browser_proxies.last_test_ok END,
	  last_tested_at = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN '' ELSE browser_proxies.last_tested_at END,
	  last_test_engine = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN '' ELSE browser_proxies.last_test_engine END,
	  last_test_connector_type = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN '' ELSE browser_proxies.last_test_connector_type END,
	  last_test_fingerprint = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN '' ELSE browser_proxies.last_test_fingerprint END,
	  last_ip_health_json = CASE WHEN COALESCE(browser_proxies.proxy_config, '') != COALESCE(excluded.proxy_config, '') THEN '' ELSE browser_proxies.last_ip_health_json END`

func proxyUpsertArgs(proxy Proxy, now string) []any {
	autoRefreshInt := 0
	if proxy.SourceAutoRefresh {
		autoRefreshInt = 1
	}
	sourceMissingInt := 0
	if proxy.SourceMissing {
		sourceMissingInt = 1
	}
	return []any{
		proxy.ProxyId, proxy.ProxyName, proxy.ProxyConfig, "", proxy.DnsServers, proxy.GroupName,
		proxy.SourceID, proxy.SourceURL, proxy.SourceNamePrefix, autoRefreshInt, proxy.SourceRefreshIntervalM, proxy.SourceLastRefreshAt,
		proxy.SourceFetchProxyID, proxy.SourceLastRefreshError,
		sourceMissingInt, proxy.SourceMissingSince,
		proxy.SortOrder, now,
	}
}

func upsertProxy(exec proxySQLExecutor, proxy Proxy) error {
	now := time.Now().Format(time.RFC3339)
	if _, err := exec.Exec(upsertProxySQL, proxyUpsertArgs(proxy, now)...); err != nil {
		return fmt.Errorf("保存代理失败: %w", err)
	}
	return nil
}

// ReplaceAll 以单事务差分同步全量代理列表：仅删除已移除的 proxy_id，再用预编译语句更新/插入；
// proxy_config 未变化时保留已有测速与 IP 健康观测结果，proxy_config 变化时原子重置过期缓存。
func (d *SQLiteProxyDAO) ReplaceAll(proxies []Proxy) error {
	tx, err := d.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	keepIDs := make(map[string]struct{}, len(proxies))
	for _, proxy := range proxies {
		keepIDs[proxy.ProxyId] = struct{}{}
	}

	rows, err := tx.Query(`SELECT proxy_id FROM browser_proxies`)
	if err != nil {
		return err
	}
	var staleIDs []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return err
		}
		if _, keep := keepIDs[id]; !keep {
			staleIDs = append(staleIDs, id)
		}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	_ = rows.Close()

	if len(staleIDs) > 0 {
		delStmt, err := tx.Prepare(`DELETE FROM browser_proxies WHERE proxy_id = ?`)
		if err != nil {
			return err
		}
		for _, id := range staleIDs {
			if _, err := delStmt.Exec(id); err != nil {
				_ = delStmt.Close()
				return err
			}
		}
		_ = delStmt.Close()
	}

	if len(proxies) > 0 {
		upsertStmt, err := tx.Prepare(upsertProxySQL)
		if err != nil {
			return err
		}
		now := time.Now().Format(time.RFC3339)
		for _, proxy := range proxies {
			if _, err := upsertStmt.Exec(proxyUpsertArgs(proxy, now)...); err != nil {
				_ = upsertStmt.Close()
				return fmt.Errorf("保存代理失败: %w", err)
			}
		}
		_ = upsertStmt.Close()
	}

	return tx.Commit()
}

// Delete 删除单个代理
func (d *SQLiteProxyDAO) Delete(proxyId string) error {
	_, err := d.db.Exec(`DELETE FROM browser_proxies WHERE proxy_id = ?`, proxyId)
	if err != nil {
		return fmt.Errorf("删除代理失败: %w", err)
	}
	return nil
}

// DeleteAll 清空代理表（批量保存前使用）
func (d *SQLiteProxyDAO) DeleteAll() error {
	_, err := d.db.Exec(`DELETE FROM browser_proxies`)
	if err != nil {
		return fmt.Errorf("清空代理表失败: %w", err)
	}
	return nil
}

// UpdateSpeedResult 更新单个代理的测速结果
func (d *SQLiteProxyDAO) UpdateSpeedResult(proxyId string, ok bool, latencyMs int64, testedAt string) error {
	okInt := 0
	if ok {
		okInt = 1
	}
	_, err := d.db.Exec(`
		UPDATE browser_proxies SET last_latency_ms=?, last_test_ok=?, last_tested_at=?,
		last_test_engine='', last_test_connector_type='', last_test_fingerprint=''
		WHERE proxy_id=?`, latencyMs, okInt, testedAt, proxyId)
	if err != nil {
		return fmt.Errorf("更新测速结果失败: %w", err)
	}
	return nil
}

func (d *SQLiteProxyDAO) UpdateSpeedResultWithProvenance(proxyId string, ok bool, latencyMs int64, testedAt string, engine string, connectorType string, fingerprint string) error {
	okInt := 0
	if ok {
		okInt = 1
	}
	_, err := d.db.Exec(`
		UPDATE browser_proxies SET last_latency_ms=?, last_test_ok=?, last_tested_at=?,
		last_test_engine=?, last_test_connector_type=?, last_test_fingerprint=?
		WHERE proxy_id=?`, latencyMs, okInt, testedAt, engine, connectorType, fingerprint, proxyId)
	if err != nil {
		return fmt.Errorf("更新测速结果来源失败: %w", err)
	}
	return nil
}

// BatchUpdateSpeedResultsWithProvenance 在单个事务内批量更新测速结果。
func (d *SQLiteProxyDAO) BatchUpdateSpeedResultsWithProvenance(items []ProxySpeedProvenanceUpdate) error {
	if len(items) == 0 {
		return nil
	}
	tx, err := d.db.Begin()
	if err != nil {
		return fmt.Errorf("开启批量测速写库事务失败: %w", err)
	}
	defer tx.Rollback()

	stmt, err := tx.Prepare(`
		UPDATE browser_proxies SET last_latency_ms=?, last_test_ok=?, last_tested_at=?,
		last_test_engine=?, last_test_connector_type=?, last_test_fingerprint=?
		WHERE proxy_id=?`)
	if err != nil {
		return fmt.Errorf("预编译测速更新语句失败: %w", err)
	}
	defer stmt.Close()

	for _, item := range items {
		if strings.TrimSpace(item.ProxyId) == "" {
			continue
		}
		okInt := 0
		if item.Ok {
			okInt = 1
		}
		if _, err := stmt.Exec(item.LatencyMs, okInt, item.TestedAt, item.Engine, item.ConnectorType, item.Fingerprint, item.ProxyId); err != nil {
			return fmt.Errorf("批量更新测速结果失败: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("提交批量测速事务失败: %w", err)
	}
	return nil
}

// UpdateIPHealthResult 更新单个代理的 IP 健康检测结果（JSON 字符串）
func (d *SQLiteProxyDAO) UpdateIPHealthResult(proxyId string, healthJSON string) error {
	_, err := d.db.Exec(`
		UPDATE browser_proxies SET last_ip_health_json=?
		WHERE proxy_id=?`, healthJSON, proxyId)
	if err != nil {
		return fmt.Errorf("更新 IP 健康结果失败: %w", err)
	}
	return nil
}

// BatchUpdateIPHealthResults 在单个事务内批量更新 IP 健康检测结果。
func (d *SQLiteProxyDAO) BatchUpdateIPHealthResults(items map[string]string) error {
	if len(items) == 0 {
		return nil
	}
	tx, err := d.db.Begin()
	if err != nil {
		return fmt.Errorf("开启批量 IP 健康写库事务失败: %w", err)
	}
	defer tx.Rollback()

	stmt, err := tx.Prepare(`UPDATE browser_proxies SET last_ip_health_json=? WHERE proxy_id=?`)
	if err != nil {
		return fmt.Errorf("预编译 IP 健康更新语句失败: %w", err)
	}
	defer stmt.Close()

	for proxyID, healthJSON := range items {
		if strings.TrimSpace(proxyID) == "" {
			continue
		}
		if _, err := stmt.Exec(healthJSON, proxyID); err != nil {
			return fmt.Errorf("批量更新 IP 健康结果失败: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("提交批量 IP 健康事务失败: %w", err)
	}
	return nil
}

func scanProxies(rows *sql.Rows) ([]Proxy, error) {
	var list []Proxy
	for rows.Next() {
		var p Proxy
		var ignoredPreferredKernel string
		var ignoredConnectorType string
		var okInt int
		var autoRefreshInt int
		var sourceMissingInt int
		if err := rows.Scan(
			&p.ProxyId, &p.ProxyName, &p.ProxyConfig, &ignoredPreferredKernel, &p.DnsServers, &p.GroupName,
			&p.SourceID, &p.SourceURL, &p.SourceNamePrefix, &autoRefreshInt, &p.SourceRefreshIntervalM, &p.SourceLastRefreshAt,
			&p.SourceFetchProxyID, &p.SourceLastRefreshError,
			&sourceMissingInt, &p.SourceMissingSince,
			&p.LastLatencyMs, &okInt, &p.LastTestedAt, &p.LastTestEngine, &ignoredConnectorType, &p.LastTestFingerprint,
			&p.LastIPHealthJSON, &p.SortOrder,
		); err != nil {
			return nil, fmt.Errorf("读取代理行失败: %w", err)
		}
		p.LastTestOk = okInt == 1
		p.SourceAutoRefresh = autoRefreshInt == 1
		p.SourceMissing = sourceMissingInt == 1
		list = append(list, p)
	}
	return list, rows.Err()
}
