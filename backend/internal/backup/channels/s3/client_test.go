package s3

import (
	"ant-chrome/backend/internal/backup/channels"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestNewClientRequiresCredentials(t *testing.T) {
	if _, err := NewClient(Config{Bucket: "backup-bucket"}); err == nil || !strings.Contains(err.Error(), "access key ID") {
		t.Fatalf("NewClient error = %v, want access key validation", err)
	}
}

func TestClientTestUsesPathStyleAndSignature(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodHead {
			t.Errorf("request method = %s, want HEAD", request.Method)
		}
		if request.URL.Path != "/backup-bucket" {
			t.Errorf("request path = %s, want /backup-bucket", request.URL.Path)
		}
		if request.Header.Get("x-amz-content-sha256") == "" {
			t.Error("missing x-amz-content-sha256 header")
		}
		if !strings.HasPrefix(request.Header.Get("Authorization"), "AWS4-HMAC-SHA256 ") {
			t.Error("missing AWS Signature V4 authorization")
		}
		response.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if err := client.Test(context.Background()); err != nil {
		t.Fatalf("Test: %v", err)
	}
}

func TestBucketURLUsesVirtualHostStyle(t *testing.T) {
	client, err := NewClient(Config{
		Endpoint:        "https://s3.example.com",
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	target, err := client.bucketURL()
	if err != nil {
		t.Fatalf("bucketURL: %v", err)
	}
	if target.Host != "backup-bucket.s3.example.com" || target.Path != "/" {
		t.Fatalf("bucket URL = %s, want virtual host style", target.String())
	}
}

func TestClientUploadListDownloadWithPrefixAndPagination(t *testing.T) {
	store := newMemoryS3()
	server := httptest.NewServer(store.handler())
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		Prefix:          "ant-chrome/backups/",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if client.ID() != channels.S3 {
		t.Fatalf("client ID = %q, want %q", client.ID(), channels.S3)
	}
	if err := client.Test(context.Background()); err != nil {
		t.Fatalf("Test: %v", err)
	}

	localPath := filepath.Join(t.TempDir(), "source.zip")
	content := []byte("s3-backup-content")
	if err := os.WriteFile(localPath, content, 0o644); err != nil {
		t.Fatal(err)
	}
	updates := make([]channels.UploadProgress, 0, 1)
	remoteFile, err := client.UploadWithProgress(context.Background(), localPath, "ant-chrome-backup-20260831.zip", func(progress channels.UploadProgress) {
		updates = append(updates, progress)
	})
	if err != nil {
		t.Fatalf("upload: %v", err)
	}
	if remoteFile.Name != "ant-chrome-backup-20260831.zip" || remoteFile.Size != int64(len(content)) {
		t.Fatalf("remote file = %+v, want uploaded ZIP", remoteFile)
	}
	if len(updates) == 0 || updates[len(updates)-1].BytesTransferred != int64(len(content)) {
		t.Fatalf("progress updates = %+v, want completed transfer", updates)
	}
	if updates[len(updates)-1].Stage != channels.UploadProgressStageVerifying {
		t.Fatalf("last progress stage = %q, want %q", updates[len(updates)-1].Stage, channels.UploadProgressStageVerifying)
	}

	metadataPath := filepath.Join(t.TempDir(), "source.json")
	metadata := []byte(`{"format":"ant-chrome-backup-metadata"}`)
	if err := os.WriteFile(metadataPath, metadata, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := client.UploadMetadata(context.Background(), metadataPath, "ant-chrome-backup-20260831.json"); err != nil {
		t.Fatalf("upload metadata: %v", err)
	}

	metadataDownloadPath := filepath.Join(t.TempDir(), `nested`, `restore.json`)
	if err := client.DownloadMetadata(context.Background(), `ant-chrome-backup-20260831.json`, metadataDownloadPath); err != nil {
		t.Fatalf(`download metadata: %v`, err)
	}
	metadataDownloaded, err := os.ReadFile(metadataDownloadPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(metadataDownloaded, metadata) {
		t.Fatalf(`downloaded metadata = %q, want %q`, metadataDownloaded, metadata)
	}

	items, err := client.List(context.Background())
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(items) != 2 || items[0].Name != "ant-chrome-backup-20260831.zip" || items[1].Name != "ant-chrome-backup-20260830.zip" {
		t.Fatalf("listed items = %+v, want paginated ZIP objects sorted by time", items)
	}
	if store.payloadHashMismatch {
		t.Fatal("PUT request used an incorrect payload hash")
	}

	downloadPath := filepath.Join(t.TempDir(), "nested", "restore.zip")
	if err := client.Download(context.Background(), remoteFile.Name, downloadPath); err != nil {
		t.Fatalf("download: %v", err)
	}
	downloaded, err := os.ReadFile(downloadPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(downloaded, content) {
		t.Fatalf("downloaded content = %q, want %q", downloaded, content)
	}
}

func TestClientTreatsTimedOutPutAsCompletedWhenRemoteFileExists(t *testing.T) {
	store := newMemoryS3()
	store.hangPutResponse = true
	server := httptest.NewServer(store.handler())
	defer server.Close()
	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          `us-east-1`,
		Bucket:          `backup-bucket`,
		AccessKeyID:     `access-key`,
		SecretAccessKey: `secret-key`,
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatal(err)
	}
	client.controlTimeout = 100 * time.Millisecond
	transport, ok := client.httpClient.Transport.(*http.Transport)
	if !ok {
		t.Fatal(`expected cloned HTTP transport`)
	}
	transport.ResponseHeaderTimeout = 20 * time.Millisecond
	localPath := filepath.Join(t.TempDir(), `source.zip`)
	content := []byte(`completed-before-response`)
	if err := os.WriteFile(localPath, content, 0o644); err != nil {
		t.Fatal(err)
	}

	startedAt := time.Now()
	remoteFile, err := client.Upload(context.Background(), localPath, `ant-chrome-timeout-completed.zip`)
	if err != nil {
		t.Fatalf(`upload failed: %v`, err)
	}
	if remoteFile.Size != int64(len(content)) {
		t.Fatalf(`remote file size = %d, want %d`, remoteFile.Size, len(content))
	}
	if elapsed := time.Since(startedAt); elapsed > time.Second {
		t.Fatalf(`upload took %s, expected timeout recovery`, elapsed)
	}
}

func TestHashFileHonorsCancellation(t *testing.T) {
	localPath := filepath.Join(t.TempDir(), `source.zip`)
	if err := os.WriteFile(localPath, []byte(`hash-content`), 0o644); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(localPath)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := hashFile(ctx, file, int64(len(`hash-content`)), nil); err != context.Canceled {
		t.Fatalf(`hashFile error = %v, want context.Canceled`, err)
	}
}

func TestNewClientRejectsPrefixTraversal(t *testing.T) {
	_, err := NewClient(Config{
		Endpoint:        "https://s3.example.com",
		Bucket:          "backup-bucket",
		Prefix:          "backups/../other",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
	})
	if err == nil || !strings.Contains(err.Error(), "traversal") {
		t.Fatalf("NewClient error = %v, want prefix traversal validation", err)
	}
}

func TestCanonicalURIEncoding(t *testing.T) {
	cases := []struct {
		name string
		url  *url.URL
		want string
	}{
		{
			name: "empty path",
			url:  &url.URL{Path: ""},
			want: "/",
		},
		{
			name: "unreserved and slashes preserved",
			url:  &url.URL{Path: "/bucket-1/AZaz09-_.~/file.zip"},
			want: "/bucket-1/AZaz09-_.~/file.zip",
		},
		{
			name: "subdelims space at colon and utf8",
			url:  &url.URL{Path: "/backup-bucket/a!$'()*+,;=@: &中文.zip"},
			want: "/backup-bucket/a%21%24%27%28%29%2A%2B%2C%3B%3D%40%3A%20%26%E4%B8%AD%E6%96%87.zip",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := canonicalURI(tc.url); got != tc.want {
				t.Fatalf("canonicalURI(%q) = %q, want %q", tc.url.Path, got, tc.want)
			}
		})
	}
}

func TestClientSigV4SubDelimitersAndUTF8(t *testing.T) {
	store := newMemoryS3()
	store.verifySigV4Secret = "secret-key"
	store.verifySigV4Access = "access-key"
	store.verifySigV4Region = "us-east-1"
	server := httptest.NewServer(store.handler())
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		Prefix:          "dir!$'()*+,;=@:/sub",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		SessionToken:    "session-token",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if err := client.Test(context.Background()); err != nil {
		t.Fatalf("Test: %v", err)
	}

	objectName := "ant-!$'()*+,;=@: &中文.zip"
	localPath := filepath.Join(t.TempDir(), "upload.zip")
	payload := []byte("sigv4-subdelims-payload")
	if err := os.WriteFile(localPath, payload, 0o644); err != nil {
		t.Fatal(err)
	}
	uploaded, err := client.Upload(context.Background(), localPath, objectName)
	if err != nil {
		t.Fatalf("Upload with sub-delims failed: %v", err)
	}
	if uploaded.Name != objectName || uploaded.Size != int64(len(payload)) {
		t.Fatalf("uploaded = %+v, want name=%q size=%d", uploaded, objectName, len(payload))
	}

	downloadPath := filepath.Join(t.TempDir(), "downloaded.zip")
	if err := client.Download(context.Background(), objectName, downloadPath); err != nil {
		t.Fatalf("Download with sub-delims failed: %v", err)
	}
	got, err := os.ReadFile(downloadPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("downloaded = %q, want %q", got, payload)
	}
	if store.sigV4Mismatch {
		t.Fatal("server detected SigV4 signature mismatch")
	}
	if store.payloadHashMismatch {
		t.Fatal("server detected x-amz-content-sha256 mismatch")
	}
}

func TestClientMultipartUploadAndSmallPutSplit(t *testing.T) {
	store := newMemoryS3()
	store.verifySigV4Secret = "secret-key"
	store.verifySigV4Access = "access-key"
	store.verifySigV4Region = "us-east-1"
	server := httptest.NewServer(store.handler())
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		Prefix:          "ant-chrome/backups",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	client.multipartThreshold = 100
	client.multipartPartSize = 32

	// Small file <= threshold uses single PUT.
	smallPath := filepath.Join(t.TempDir(), "small.zip")
	smallPayload := bytes.Repeat([]byte("s"), 64)
	if err := os.WriteFile(smallPath, smallPayload, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := client.Upload(context.Background(), smallPath, "small.zip"); err != nil {
		t.Fatalf("small Upload: %v", err)
	}
	if store.multipartInitCount != 0 {
		t.Fatalf("small upload initiated multipart %d times, want 0", store.multipartInitCount)
	}

	// File > threshold uses Multipart Upload.
	largePath := filepath.Join(t.TempDir(), "large.zip")
	largePayload := make([]byte, 105) // 32 + 32 + 32 + 9 = 4 parts
	for i := range largePayload {
		largePayload[i] = byte('A' + (i % 26))
	}
	if err := os.WriteFile(largePath, largePayload, 0o644); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var progressUpdates []channels.UploadProgress
	remoteFile, err := client.UploadWithProgress(context.Background(), largePath, "multipart-!$'()@:.zip", func(progress channels.UploadProgress) {
		mu.Lock()
		progressUpdates = append(progressUpdates, progress)
		mu.Unlock()
	})
	if err != nil {
		t.Fatalf("multipart Upload: %v", err)
	}
	if remoteFile.Size != int64(len(largePayload)) {
		t.Fatalf("remoteFile.Size = %d, want %d", remoteFile.Size, len(largePayload))
	}

	store.mu.Lock()
	initCount := store.multipartInitCount
	partCount := store.uploadedPartCount
	completeCount := store.multipartCompleteCount
	abortCount := store.multipartAbortCount
	activeUploads := len(store.uploads)
	stored := append([]byte(nil), store.objects["ant-chrome/backups/multipart-!$'()@:.zip"]...)
	sigMismatch := store.sigV4Mismatch
	hashMismatch := store.payloadHashMismatch
	store.mu.Unlock()

	if initCount != 1 || partCount != 4 || completeCount != 1 || abortCount != 0 || activeUploads != 0 {
		t.Fatalf("multipart counters = init:%d parts:%d complete:%d abort:%d active:%d, want 1/4/1/0/0", initCount, partCount, completeCount, abortCount, activeUploads)
	}
	if !bytes.Equal(stored, largePayload) {
		t.Fatalf("stored multipart object mismatch: len=%d want=%d", len(stored), len(largePayload))
	}
	if sigMismatch || hashMismatch {
		t.Fatalf("sigMismatch=%v hashMismatch=%v, want false/false", sigMismatch, hashMismatch)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(progressUpdates) == 0 {
		t.Fatal("expected progress updates for multipart upload")
	}
	var prevBytes int64
	for _, item := range progressUpdates {
		if item.BytesTransferred < prevBytes {
			t.Fatalf("progress bytes decreased from %d to %d", prevBytes, item.BytesTransferred)
		}
		prevBytes = item.BytesTransferred
	}
	last := progressUpdates[len(progressUpdates)-1]
	if last.BytesTransferred != int64(len(largePayload)) || last.Stage != channels.UploadProgressStageVerifying {
		t.Fatalf("last progress = %+v, want total=%d stage=%q", last, len(largePayload), channels.UploadProgressStageVerifying)
	}
}

func TestClientMultipartUploadAbortsOnPartError(t *testing.T) {
	store := newMemoryS3()
	store.failPartNumber = 3
	server := httptest.NewServer(store.handler())
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	client.multipartThreshold = 50
	client.multipartPartSize = 20

	localPath := filepath.Join(t.TempDir(), "fail.zip")
	if err := os.WriteFile(localPath, bytes.Repeat([]byte("x"), 70), 0o644); err != nil {
		t.Fatal(err)
	}

	_, err = client.Upload(context.Background(), localPath, "fail-multipart.zip")
	if err == nil || !strings.Contains(err.Error(), "part 3") {
		t.Fatalf("Upload error = %v, want part 3 failure", err)
	}

	store.mu.Lock()
	abortCount := store.multipartAbortCount
	activeUploads := len(store.uploads)
	completeCount := store.multipartCompleteCount
	_, exists := store.objects["fail-multipart.zip"]
	store.mu.Unlock()

	if abortCount != 1 || activeUploads != 0 || completeCount != 0 || exists {
		t.Fatalf("expected abort on part failure: abort=%d active=%d complete=%d exists=%v", abortCount, activeUploads, completeCount, exists)
	}
}

func TestClientMultipartUploadAbortsOnContextCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	store := newMemoryS3()
	store.onUploadPart = func(partNumber int) {
		if partNumber == 2 {
			cancel()
		}
	}
	server := httptest.NewServer(store.handler())
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	client.multipartThreshold = 50
	client.multipartPartSize = 20

	localPath := filepath.Join(t.TempDir(), "cancel.zip")
	if err := os.WriteFile(localPath, bytes.Repeat([]byte("y"), 80), 0o644); err != nil {
		t.Fatal(err)
	}

	_, err = client.Upload(ctx, localPath, "cancel-multipart.zip")
	if err == nil {
		t.Fatal("expected Upload to fail after context cancel")
	}

	store.mu.Lock()
	abortCount := store.multipartAbortCount
	activeUploads := len(store.uploads)
	store.mu.Unlock()
	if abortCount != 1 || activeUploads != 0 {
		t.Fatalf("expected AbortMultipartUpload after cancel: abort=%d active=%d", abortCount, activeUploads)
	}
}

func TestPlanMultipartPartsScalesUpForLargeFiles(t *testing.T) {
	client, err := NewClient(Config{
		Bucket:          "backup-bucket",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	partSize, partCount, err := client.planMultipartParts(6 * (int64(1) << 30)) // 6 GiB
	if err != nil {
		t.Fatalf("planMultipartParts 6 GiB: %v", err)
	}
	if partSize != defaultMultipartPartSize || partCount != 96 {
		t.Fatalf("6 GiB plan = partSize:%d partCount:%d, want %d/96", partSize, partCount, defaultMultipartPartSize)
	}

	partSize, partCount, err = client.planMultipartParts(5 * (int64(1) << 40)) // 5 TiB
	if err != nil {
		t.Fatalf("planMultipartParts 5 TiB: %v", err)
	}
	if partSize <= defaultMultipartPartSize || partCount > maxMultipartParts {
		t.Fatalf("5 TiB plan = partSize:%d partCount:%d, want scaled partSize and partCount <= %d", partSize, partCount, maxMultipartParts)
	}
}

func TestClientDeleteRemovesZipAndMetadata(t *testing.T) {
	store := newMemoryS3()
	store.verifySigV4Secret = "secret-key"
	store.verifySigV4Access = "access-key"
	store.verifySigV4Region = "us-east-1"
	store.objects["ant-chrome/backups/ant-chrome-backup-20260831-020000.zip"] = []byte("zip")
	store.objects["ant-chrome/backups/ant-chrome-backup-20260831-020000.json"] = []byte("json")
	store.objects["ant-chrome/backups/ant-chrome-backup-20260831-020000.meta.json"] = []byte("meta")
	store.objects["ant-chrome/backups/ant-chrome-backup-20260831-020000.zip.meta.json"] = []byte("zipmeta")
	server := httptest.NewServer(store.handler())
	defer server.Close()

	client, err := NewClient(Config{
		Endpoint:        server.URL,
		Region:          "us-east-1",
		Bucket:          "backup-bucket",
		Prefix:          "ant-chrome/backups",
		AccessKeyID:     "access-key",
		SecretAccessKey: "secret-key",
		ForcePathStyle:  true,
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if err := client.Delete(context.Background(), "../bad.zip"); err == nil {
		t.Fatal("expected invalid filename error")
	}
	if err := client.Delete(context.Background(), "ant-chrome-backup-20260831-020000.zip"); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.sigV4Mismatch {
		t.Fatal("SigV4 signature mismatch during Delete")
	}
	for _, key := range []string{
		"ant-chrome/backups/ant-chrome-backup-20260831-020000.zip",
		"ant-chrome/backups/ant-chrome-backup-20260831-020000.json",
		"ant-chrome/backups/ant-chrome-backup-20260831-020000.meta.json",
		"ant-chrome/backups/ant-chrome-backup-20260831-020000.zip.meta.json",
	} {
		if _, exists := store.objects[key]; exists {
			t.Fatalf("S3 object %q was not deleted", key)
		}
	}
}

type memoryUploadSession struct {
	key   string
	parts map[int][]byte
	etags map[int]string
}

type memoryS3 struct {
	mu                     sync.Mutex
	objects                map[string][]byte
	uploads                map[string]*memoryUploadSession
	nextUploadSeq          int
	payloadHashMismatch    bool
	sigV4Mismatch          bool
	hangPutResponse        bool
	verifySigV4Secret      string
	verifySigV4Access      string
	verifySigV4Region      string
	failPartNumber         int
	onUploadPart           func(partNumber int)
	multipartInitCount     int
	uploadedPartCount      int
	multipartCompleteCount int
	multipartAbortCount    int
}

func newMemoryS3() *memoryS3 {
	return &memoryS3{
		objects: map[string][]byte{
			"ant-chrome/backups/ant-chrome-backup-20260830.zip": []byte("older"),
			"ant-chrome/backups/ignore.json":                    []byte("metadata"),
		},
		uploads: make(map[string]*memoryUploadSession),
	}
}

func (store *memoryS3) verifyRequestSignature(request *http.Request, payloadHash string) {
	if store.verifySigV4Secret == "" {
		return
	}
	auth := request.Header.Get("Authorization")
	amzDate := request.Header.Get("x-amz-date")
	if len(amzDate) < 8 || !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 ") {
		store.mu.Lock()
		store.sigV4Mismatch = true
		store.mu.Unlock()
		return
	}
	date := amzDate[:8]
	scope := date + "/" + store.verifySigV4Region + "/" + serviceName + "/aws4_request"

	signedHeaders := []string{"host", "x-amz-content-sha256", "x-amz-date"}
	canonicalHeaders := []string{
		"host:" + strings.ToLower(request.Host),
		"x-amz-content-sha256:" + payloadHash,
		"x-amz-date:" + amzDate,
	}
	if token := request.Header.Get("x-amz-security-token"); token != "" {
		signedHeaders = append(signedHeaders, "x-amz-security-token")
		canonicalHeaders = append(canonicalHeaders, "x-amz-security-token:"+token)
	}
	canonicalReq := strings.Join([]string{
		request.Method,
		awsUriEncode(request.URL.Path, false),
		canonicalQuery(request.URL),
		strings.Join(canonicalHeaders, "\n") + "\n",
		strings.Join(signedHeaders, ";"),
		payloadHash,
	}, "\n")
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		hexHash(canonicalReq),
	}, "\n")
	signingKey := deriveSigningKey(store.verifySigV4Secret, date, store.verifySigV4Region, serviceName)
	expectedSig := hexHMAC(signingKey, stringToSign)
	expectedAuth := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		store.verifySigV4Access,
		scope,
		strings.Join(signedHeaders, ";"),
		expectedSig,
	)
	if auth != expectedAuth {
		store.mu.Lock()
		store.sigV4Mismatch = true
		store.mu.Unlock()
	}
}

func (store *memoryS3) handler() http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		query := request.URL.Query()
		if request.URL.Path == "/backup-bucket" {
			store.verifyRequestSignature(request, request.Header.Get("x-amz-content-sha256"))
			if request.Method == http.MethodGet && query.Get("list-type") == "2" {
				store.writeList(response, query.Get("continuation-token"))
				return
			}
			if request.Method != http.MethodHead {
				response.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			response.WriteHeader(http.StatusOK)
			return
		}
		key := strings.TrimPrefix(request.URL.Path, "/backup-bucket/")
		switch request.Method {
		case http.MethodGet:
			store.verifyRequestSignature(request, request.Header.Get("x-amz-content-sha256"))
			if query.Get("list-type") == "2" {
				store.writeList(response, query.Get("continuation-token"))
				return
			}
			store.writeObject(response, key)
		case http.MethodPost:
			if _, isInit := query["uploads"]; isInit {
				store.verifyRequestSignature(request, request.Header.Get("x-amz-content-sha256"))
				store.mu.Lock()
				store.nextUploadSeq++
				store.multipartInitCount++
				uploadID := fmt.Sprintf("upload-%d+special/id", store.nextUploadSeq)
				store.uploads[uploadID] = &memoryUploadSession{
					key:   key,
					parts: make(map[int][]byte),
					etags: make(map[int]string),
				}
				store.mu.Unlock()
				response.Header().Set("Content-Type", "application/xml")
				_, _ = fmt.Fprintf(response, `<InitiateMultipartUploadResult><Bucket>backup-bucket</Bucket><Key>%s</Key><UploadId>%s</UploadId></InitiateMultipartUploadResult>`, key, uploadID)
				return
			}
			if uploadID := query.Get("uploadId"); uploadID != "" {
				payload, err := io.ReadAll(request.Body)
				if err != nil {
					response.WriteHeader(http.StatusBadRequest)
					return
				}
				digest := sha256.Sum256(payload)
				payloadHash := hex.EncodeToString(digest[:])
				if request.Header.Get("x-amz-content-sha256") != payloadHash {
					store.mu.Lock()
					store.payloadHashMismatch = true
					store.mu.Unlock()
				}
				store.verifyRequestSignature(request, payloadHash)

				var completeReq completeMultipartUploadRequest
				if err := xml.Unmarshal(payload, &completeReq); err != nil {
					response.WriteHeader(http.StatusBadRequest)
					return
				}
				store.mu.Lock()
				session, ok := store.uploads[uploadID]
				if !ok || session.key != key {
					store.mu.Unlock()
					response.WriteHeader(http.StatusNotFound)
					return
				}
				sort.Slice(completeReq.Parts, func(i, j int) bool {
					return completeReq.Parts[i].PartNumber < completeReq.Parts[j].PartNumber
				})
				var assembled bytes.Buffer
				for _, part := range completeReq.Parts {
					partBytes, exists := session.parts[part.PartNumber]
					if !exists || session.etags[part.PartNumber] != part.ETag {
						store.mu.Unlock()
						response.WriteHeader(http.StatusBadRequest)
						return
					}
					assembled.Write(partBytes)
				}
				store.objects[key] = assembled.Bytes()
				delete(store.uploads, uploadID)
				store.multipartCompleteCount++
				store.mu.Unlock()
				response.Header().Set("Content-Type", "application/xml")
				_, _ = fmt.Fprintf(response, `<CompleteMultipartUploadResult><Bucket>backup-bucket</Bucket><Key>%s</Key></CompleteMultipartUploadResult>`, key)
				return
			}
			response.WriteHeader(http.StatusBadRequest)
		case http.MethodPut:
			payload, err := io.ReadAll(request.Body)
			if err != nil {
				response.WriteHeader(http.StatusBadRequest)
				return
			}
			digest := sha256.Sum256(payload)
			payloadHash := hex.EncodeToString(digest[:])
			if request.Header.Get("x-amz-content-sha256") != payloadHash {
				store.mu.Lock()
				store.payloadHashMismatch = true
				store.mu.Unlock()
			}
			store.verifyRequestSignature(request, payloadHash)

			if uploadID := query.Get("uploadId"); uploadID != "" {
				partNumber, err := strconv.Atoi(query.Get("partNumber"))
				if err != nil || partNumber <= 0 {
					response.WriteHeader(http.StatusBadRequest)
					return
				}
				if store.onUploadPart != nil {
					store.onUploadPart(partNumber)
				}
				if store.failPartNumber > 0 && partNumber == store.failPartNumber {
					response.WriteHeader(http.StatusInternalServerError)
					_, _ = fmt.Fprint(response, "injected part failure")
					return
				}
				etag := fmt.Sprintf(`"%s"`, payloadHash[:16])
				store.mu.Lock()
				session, ok := store.uploads[uploadID]
				if !ok || session.key != key {
					store.mu.Unlock()
					response.WriteHeader(http.StatusNotFound)
					return
				}
				session.parts[partNumber] = append([]byte(nil), payload...)
				session.etags[partNumber] = etag
				store.uploadedPartCount++
				store.mu.Unlock()
				response.Header().Set("ETag", etag)
				response.WriteHeader(http.StatusOK)
				return
			}

			store.mu.Lock()
			store.objects[key] = append([]byte(nil), payload...)
			store.mu.Unlock()
			if store.hangPutResponse {
				<-request.Context().Done()
				return
			}
			response.WriteHeader(http.StatusOK)
		case http.MethodDelete:
			store.verifyRequestSignature(request, request.Header.Get("x-amz-content-sha256"))
			if uploadID := query.Get("uploadId"); uploadID != "" {
				store.mu.Lock()
				delete(store.uploads, uploadID)
				store.multipartAbortCount++
				store.mu.Unlock()
				response.WriteHeader(http.StatusNoContent)
				return
			}
			store.mu.Lock()
			delete(store.objects, key)
			store.mu.Unlock()
			response.WriteHeader(http.StatusNoContent)
		case http.MethodHead:
			store.verifyRequestSignature(request, request.Header.Get("x-amz-content-sha256"))
			store.writeHead(response, key)
		default:
			response.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
}

func (store *memoryS3) writeList(response http.ResponseWriter, token string) {
	response.Header().Set("Content-Type", "application/xml")
	if token == "page-2" {
		_, _ = fmt.Fprint(response, `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>ant-chrome/backups/ant-chrome-backup-20260830.zip</Key><LastModified>2026-08-30T10:00:00Z</LastModified><Size>5</Size></Contents><Contents><Key>ant-chrome/backups/ignore.json</Key><LastModified>2026-08-30T10:00:00Z</LastModified><Size>8</Size></Contents></ListBucketResult>`)
		return
	}
	_, _ = fmt.Fprint(response, `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>page-2</NextContinuationToken><Contents><Key>ant-chrome/backups/ant-chrome-backup-20260831.zip</Key><LastModified>2026-08-31T10:00:00Z</LastModified><Size>17</Size></Contents></ListBucketResult>`)
}

func (store *memoryS3) writeObject(response http.ResponseWriter, key string) {
	store.mu.Lock()
	payload, exists := store.objects[key]
	store.mu.Unlock()
	if !exists {
		response.WriteHeader(http.StatusNotFound)
		return
	}
	response.Header().Set("Content-Length", strconv.Itoa(len(payload)))
	_, _ = response.Write(payload)
}

func (store *memoryS3) writeHead(response http.ResponseWriter, key string) {
	store.mu.Lock()
	payload, exists := store.objects[key]
	store.mu.Unlock()
	if !exists {
		response.WriteHeader(http.StatusNotFound)
		return
	}
	response.Header().Set("Content-Length", strconv.Itoa(len(payload)))
	response.Header().Set("Last-Modified", time.Date(2026, 8, 31, 10, 0, 0, 0, time.UTC).Format(http.TimeFormat))
	response.WriteHeader(http.StatusOK)
}
