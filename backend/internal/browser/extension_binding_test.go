package browser

import "testing"

// 内置插件的逻辑 ID 不是 32 位合法 Chrome ID，绑定列表必须原样保留，不能被格式过滤丢弃。
func TestDedupeExtensionIDsKeepsBuiltinLogicalIDs(t *testing.T) {
	const builtinID = "ababababcdcdcdefefefefghghghgh"
	const normalID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	ids := dedupeExtensionIDs([]string{" " + builtinID + " ", "", builtinID, normalID})
	if len(ids) != 2 {
		t.Fatalf("去重结果 = %#v, want 2 项", ids)
	}
	if ids[0] != builtinID {
		t.Fatalf("内置插件逻辑 ID 被过滤或顺序错乱: %#v", ids)
	}
	if ids[1] != normalID {
		t.Fatalf("普通 ID 顺序错误: %#v", ids)
	}
}
