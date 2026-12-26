export namespace backend {
	
	export class AppDownloadedUpdate {
	    version: string;
	    assetName: string;
	    installerPath: string;
	
	    static createFrom(source: any = {}) {
	        return new AppDownloadedUpdate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.assetName = source["assetName"];
	        this.installerPath = source["installerPath"];
	    }
	}
	export class AppUpdateAsset {
	    name: string;
	    url: string;
	    sha256: string;
	
	    static createFrom(source: any = {}) {
	        return new AppUpdateAsset(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.url = source["url"];
	        this.sha256 = source["sha256"];
	    }
	}
	export class AppUpdateInfo {
	    ok: boolean;
	    currentVersion: string;
	    latestVersion: string;
	    updateAvailable: boolean;
	    releaseUrl: string;
	    notesUrl: string;
	    force: boolean;
	    assets: Record<string, AppUpdateAsset>;
	    versions: string[];
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new AppUpdateInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.currentVersion = source["currentVersion"];
	        this.latestVersion = source["latestVersion"];
	        this.updateAvailable = source["updateAvailable"];
	        this.releaseUrl = source["releaseUrl"];
	        this.notesUrl = source["notesUrl"];
	        this.force = source["force"];
	        this.assets = this.convertValues(source["assets"], AppUpdateAsset, true);
	        this.versions = source["versions"];
	        this.error = source["error"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class BackupLocalHistoryItem {
	    name: string;
	    path: string;
	    size: number;
	    modifiedAt: string;
	    createdAt?: string;
	    metadataAvailable: boolean;
	    metadataError?: string;
	    metadataOrphan?: boolean;
	    appName?: string;
	    appVersion?: string;
	    packageType?: string;
	    profileCount?: number;
	    profileNames?: string[];
	
	    static createFrom(source: any = {}) {
	        return new BackupLocalHistoryItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.size = source["size"];
	        this.modifiedAt = source["modifiedAt"];
	        this.createdAt = source["createdAt"];
	        this.metadataAvailable = source["metadataAvailable"];
	        this.metadataError = source["metadataError"];
	        this.metadataOrphan = source["metadataOrphan"];
	        this.appName = source["appName"];
	        this.appVersion = source["appVersion"];
	        this.packageType = source["packageType"];
	        this.profileCount = source["profileCount"];
	        this.profileNames = source["profileNames"];
	    }
	}
	export class BackupLocalSettings {
	    localDirectory: string;
	
	    static createFrom(source: any = {}) {
	        return new BackupLocalSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.localDirectory = source["localDirectory"];
	    }
	}
	export class BackupSelectLocalDirectoryResult {
	    cancelled: boolean;
	    localDirectory: string;
	
	    static createFrom(source: any = {}) {
	        return new BackupSelectLocalDirectoryResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.cancelled = source["cancelled"];
	        this.localDirectory = source["localDirectory"];
	    }
	}
	export class BatchProxyAssignResult {
	    assignedCount: number;
	    unassignedCount: number;
	    skippedRunningIds: string[];
	    updatedProfileIds: string[];
	
	    static createFrom(source: any = {}) {
	        return new BatchProxyAssignResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.assignedCount = source["assignedCount"];
	        this.unassignedCount = source["unassignedCount"];
	        this.skippedRunningIds = source["skippedRunningIds"];
	        this.updatedProfileIds = source["updatedProfileIds"];
	    }
	}
	export class BookmarkSyncResult {
	    total: number;
	    synced: number;
	    skipped: number;
	    failed: number;
	    skippedList: string[];
	    failedList: string[];
	
	    static createFrom(source: any = {}) {
	        return new BookmarkSyncResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.total = source["total"];
	        this.synced = source["synced"];
	        this.skipped = source["skipped"];
	        this.failed = source["failed"];
	        this.skippedList = source["skippedList"];
	        this.failedList = source["failedList"];
	    }
	}
	export class BrowserCoreDownloadTarget {
	    platform: string;
	    arch: string;
	    label: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserCoreDownloadTarget(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.platform = source["platform"];
	        this.arch = source["arch"];
	        this.label = source["label"];
	    }
	}
	export class BrowserCoreDownloadRecommendation {
	    source: string;
	    target: BrowserCoreDownloadTarget;
	    releaseTag: string;
	    assetName: string;
	    downloadUrl: string;
	    releasesUrl: string;
	    namePlaceholder: string;
	    isPrerelease: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BrowserCoreDownloadRecommendation(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.source = source["source"];
	        this.target = this.convertValues(source["target"], BrowserCoreDownloadTarget);
	        this.releaseTag = source["releaseTag"];
	        this.assetName = source["assetName"];
	        this.downloadUrl = source["downloadUrl"];
	        this.releasesUrl = source["releasesUrl"];
	        this.namePlaceholder = source["namePlaceholder"];
	        this.isPrerelease = source["isPrerelease"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class BrowserCoreSystemCandidate {
	    kind: string;
	    coreName: string;
	    corePath: string;
	    executablePath: string;
	    engineType: string;
	    alreadyRegistered: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BrowserCoreSystemCandidate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.coreName = source["coreName"];
	        this.corePath = source["corePath"];
	        this.executablePath = source["executablePath"];
	        this.engineType = source["engineType"];
	        this.alreadyRegistered = source["alreadyRegistered"];
	    }
	}
	export class BrowserCoreSystemImportResult {
	    candidates: BrowserCoreSystemCandidate[];
	    importedCores: config.BrowserCore[];
	    skippedCount: number;
	    discoveredCount: number;
	
	    static createFrom(source: any = {}) {
	        return new BrowserCoreSystemImportResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.candidates = this.convertValues(source["candidates"], BrowserCoreSystemCandidate);
	        this.importedCores = this.convertValues(source["importedCores"], config.BrowserCore);
	        this.skippedCount = source["skippedCount"];
	        this.discoveredCount = source["discoveredCount"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class BrowserExtensionManualDownloadFile {
	    fileName: string;
	    filePath: string;
	    sizeBytes: number;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserExtensionManualDownloadFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.fileName = source["fileName"];
	        this.filePath = source["filePath"];
	        this.sizeBytes = source["sizeBytes"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class BrowserExtensionManualInstallGuide {
	    extensionId: string;
	    storeUrl: string;
	    downloadUrl: string;
	    downloadDir: string;
	    fileName: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserExtensionManualInstallGuide(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.extensionId = source["extensionId"];
	        this.storeUrl = source["storeUrl"];
	        this.downloadUrl = source["downloadUrl"];
	        this.downloadDir = source["downloadDir"];
	        this.fileName = source["fileName"];
	    }
	}
	export class BrowserExtensionWebStoreRequest {
	    query: string;
	    useProxy: boolean;
	    proxyConfig: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserExtensionWebStoreRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.query = source["query"];
	        this.useProxy = source["useProxy"];
	        this.proxyConfig = source["proxyConfig"];
	    }
	}
	export class BrowserFingerprintCapabilityItem {
	    arg: string;
	    label: string;
	    sample: string;
	    runtimeArg: string;
	    support: Record<string, string>;
	    note: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserFingerprintCapabilityItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.arg = source["arg"];
	        this.label = source["label"];
	        this.sample = source["sample"];
	        this.runtimeArg = source["runtimeArg"];
	        this.support = source["support"];
	        this.note = source["note"];
	    }
	}
	export class BrowserFingerprintCapabilityGroup {
	    key: string;
	    label: string;
	    items: BrowserFingerprintCapabilityItem[];
	
	    static createFrom(source: any = {}) {
	        return new BrowserFingerprintCapabilityGroup(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.key = source["key"];
	        this.label = source["label"];
	        this.items = this.convertValues(source["items"], BrowserFingerprintCapabilityItem);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class BrowserFingerprintCapabilityRow {
	    capability: string;
	    status: string;
	    inputArg: string;
	    runtimeArg: string;
	    action: string;
	    note: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserFingerprintCapabilityRow(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.capability = source["capability"];
	        this.status = source["status"];
	        this.inputArg = source["inputArg"];
	        this.runtimeArg = source["runtimeArg"];
	        this.action = source["action"];
	        this.note = source["note"];
	    }
	}
	export class BrowserFingerprintCapabilityReport {
	    profileId: string;
	    coreId: string;
	    coreName: string;
	    engineType: string;
	    engineSource: string;
	    chromeVersion: string;
	    chromeMajor: number;
	    versionStatus: string;
	    rawArgs: string[];
	    launchArgs: string[];
	    rows: BrowserFingerprintCapabilityRow[];
	    warnings: string[];
	
	    static createFrom(source: any = {}) {
	        return new BrowserFingerprintCapabilityReport(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileId = source["profileId"];
	        this.coreId = source["coreId"];
	        this.coreName = source["coreName"];
	        this.engineType = source["engineType"];
	        this.engineSource = source["engineSource"];
	        this.chromeVersion = source["chromeVersion"];
	        this.chromeMajor = source["chromeMajor"];
	        this.versionStatus = source["versionStatus"];
	        this.rawArgs = source["rawArgs"];
	        this.launchArgs = source["launchArgs"];
	        this.rows = this.convertValues(source["rows"], BrowserFingerprintCapabilityRow);
	        this.warnings = source["warnings"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class BrowserFingerprintCapabilityVersion {
	    key: string;
	    label: string;
	    minMajor: number;
	    maxMajor: number;
	    source: string;
	    note: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserFingerprintCapabilityVersion(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.key = source["key"];
	        this.label = source["label"];
	        this.minMajor = source["minMajor"];
	        this.maxMajor = source["maxMajor"];
	        this.source = source["source"];
	        this.note = source["note"];
	    }
	}
	export class BrowserFingerprintCapabilityTable {
	    schemaVersion: number;
	    updatedAt: string;
	    engineType?: string;
	    engineLabel?: string;
	    notes: string[];
	    currentVersionKey: string;
	    currentMajor: number;
	    versions: BrowserFingerprintCapabilityVersion[];
	    groups: BrowserFingerprintCapabilityGroup[];
	    warnings: string[];
	
	    static createFrom(source: any = {}) {
	        return new BrowserFingerprintCapabilityTable(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schemaVersion = source["schemaVersion"];
	        this.updatedAt = source["updatedAt"];
	        this.engineType = source["engineType"];
	        this.engineLabel = source["engineLabel"];
	        this.notes = source["notes"];
	        this.currentVersionKey = source["currentVersionKey"];
	        this.currentMajor = source["currentMajor"];
	        this.versions = this.convertValues(source["versions"], BrowserFingerprintCapabilityVersion);
	        this.groups = this.convertValues(source["groups"], BrowserFingerprintCapabilityGroup);
	        this.warnings = source["warnings"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class BrowserProfileBatchCreateInput {
	    namePrefix: string;
	    startIndex: number;
	    count: number;
	    coreId: string;
	    groupId: string;
	    tags: string[];
	    baseFingerprintArgs: string[];
	    launchArgs: string[];
	    proxyStrategy: string;
	    proxyGroupName: string;
	    randomizeFingerprint: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BrowserProfileBatchCreateInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.namePrefix = source["namePrefix"];
	        this.startIndex = source["startIndex"];
	        this.count = source["count"];
	        this.coreId = source["coreId"];
	        this.groupId = source["groupId"];
	        this.tags = source["tags"];
	        this.baseFingerprintArgs = source["baseFingerprintArgs"];
	        this.launchArgs = source["launchArgs"];
	        this.proxyStrategy = source["proxyStrategy"];
	        this.proxyGroupName = source["proxyGroupName"];
	        this.randomizeFingerprint = source["randomizeFingerprint"];
	    }
	}
	export class DefaultBrowserStatus {
	    supported: boolean;
	    registered: boolean;
	    isDefaultHttp: boolean;
	    isDefaultHttps: boolean;
	    executablePath: string;
	    registeredPath: string;
	    needsRefresh: boolean;
	    previousBrowserName: string;
	    reason: string;
	
	    static createFrom(source: any = {}) {
	        return new DefaultBrowserStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.supported = source["supported"];
	        this.registered = source["registered"];
	        this.isDefaultHttp = source["isDefaultHttp"];
	        this.isDefaultHttps = source["isDefaultHttps"];
	        this.executablePath = source["executablePath"];
	        this.registeredPath = source["registeredPath"];
	        this.needsRefresh = source["needsRefresh"];
	        this.previousBrowserName = source["previousBrowserName"];
	        this.reason = source["reason"];
	    }
	}
	export class ProfileConsistencyReport {
	    profileId: string;
	    level: string;
	    issues: string[];
	    summary: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfileConsistencyReport(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileId = source["profileId"];
	        this.level = source["level"];
	        this.issues = source["issues"];
	        this.summary = source["summary"];
	    }
	}
	export class ProfilePackageExportOptions {
	
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageExportOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	
	    }
	}
	export class ProfilePackageExportResult {
	    cancelled: boolean;
	    zipPath: string;
	    profileCount: number;
	    fileCount: number;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageExportResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.cancelled = source["cancelled"];
	        this.zipPath = source["zipPath"];
	        this.profileCount = source["profileCount"];
	        this.fileCount = source["fileCount"];
	        this.message = source["message"];
	    }
	}
	export class ProfilePackageImportAction {
	    sourceProfileId: string;
	    sourceIndex: number;
	    mode: string;
	    profileName: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageImportAction(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourceProfileId = source["sourceProfileId"];
	        this.sourceIndex = source["sourceIndex"];
	        this.mode = source["mode"];
	        this.profileName = source["profileName"];
	    }
	}
	export class ProfilePackageImportConflict {
	    sourceProfileId: string;
	    sourceProfileName: string;
	    targetProfileId: string;
	    targetProfileName: string;
	    matchType: string;
	    targetRunning: boolean;
	    targetDeleted: boolean;
	    ambiguous: boolean;
	    targetMatches: number;
	    sourceTargetCollision: boolean;
	    sourceNameCollision: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageImportConflict(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourceProfileId = source["sourceProfileId"];
	        this.sourceProfileName = source["sourceProfileName"];
	        this.targetProfileId = source["targetProfileId"];
	        this.targetProfileName = source["targetProfileName"];
	        this.matchType = source["matchType"];
	        this.targetRunning = source["targetRunning"];
	        this.targetDeleted = source["targetDeleted"];
	        this.ambiguous = source["ambiguous"];
	        this.targetMatches = source["targetMatches"];
	        this.sourceTargetCollision = source["sourceTargetCollision"];
	        this.sourceNameCollision = source["sourceNameCollision"];
	    }
	}
	export class ProfilePackageImportOptions {
	    actions?: ProfilePackageImportAction[];
	    conflictMode: string;
	    confirmConflict: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageImportOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.actions = this.convertValues(source["actions"], ProfilePackageImportAction);
	        this.conflictMode = source["conflictMode"];
	        this.confirmConflict = source["confirmConflict"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ProfilePackageImportPreviewProfile {
	    sourceIndex: number;
	    sourceProfileId: string;
	    sourceProfileName: string;
	    targetProfileId: string;
	    targetProfileName: string;
	    matchType: string;
	    targetRunning: boolean;
	    targetDeleted: boolean;
	    ambiguous: boolean;
	    targetMatches: number;
	    sourceTargetCollision: boolean;
	    sourceNameCollision: boolean;
	    suggestedAction: string;
	    suggestedProfileName: string;
	    canOverwrite: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageImportPreviewProfile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourceIndex = source["sourceIndex"];
	        this.sourceProfileId = source["sourceProfileId"];
	        this.sourceProfileName = source["sourceProfileName"];
	        this.targetProfileId = source["targetProfileId"];
	        this.targetProfileName = source["targetProfileName"];
	        this.matchType = source["matchType"];
	        this.targetRunning = source["targetRunning"];
	        this.targetDeleted = source["targetDeleted"];
	        this.ambiguous = source["ambiguous"];
	        this.targetMatches = source["targetMatches"];
	        this.sourceTargetCollision = source["sourceTargetCollision"];
	        this.sourceNameCollision = source["sourceNameCollision"];
	        this.suggestedAction = source["suggestedAction"];
	        this.suggestedProfileName = source["suggestedProfileName"];
	        this.canOverwrite = source["canOverwrite"];
	    }
	}
	export class ProfilePackageImportPreview {
	    profiles: ProfilePackageImportPreviewProfile[];
	    cancelled: boolean;
	    zipPath: string;
	    profileCount: number;
	    conflictCount: number;
	    canOverwrite: boolean;
	    conflicts: ProfilePackageImportConflict[];
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageImportPreview(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profiles = this.convertValues(source["profiles"], ProfilePackageImportPreviewProfile);
	        this.cancelled = source["cancelled"];
	        this.zipPath = source["zipPath"];
	        this.profileCount = source["profileCount"];
	        this.conflictCount = source["conflictCount"];
	        this.canOverwrite = source["canOverwrite"];
	        this.conflicts = this.convertValues(source["conflicts"], ProfilePackageImportConflict);
	        this.message = source["message"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class ProfilePackageImportResult {
	    renamedCount: number;
	    cancelled: boolean;
	    importedCount: number;
	    createdCount: number;
	    overwrittenCount: number;
	    profileMappings: Record<string, string>;
	    warnings: string[];
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfilePackageImportResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.renamedCount = source["renamedCount"];
	        this.cancelled = source["cancelled"];
	        this.importedCount = source["importedCount"];
	        this.createdCount = source["createdCount"];
	        this.overwrittenCount = source["overwrittenCount"];
	        this.profileMappings = source["profileMappings"];
	        this.warnings = source["warnings"];
	        this.message = source["message"];
	    }
	}
	export class ProxyBridgeWarmupResult {
	    proxyId: string;
	    ok: boolean;
	    engine: string;
	    socksUrl: string;
	    latencyMs: number;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyBridgeWarmupResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.ok = source["ok"];
	        this.engine = source["engine"];
	        this.socksUrl = source["socksUrl"];
	        this.latencyMs = source["latencyMs"];
	        this.error = source["error"];
	    }
	}
	export class ProxyBrowserProbeRequest {
	    proxyId: string;
	    urls: string[];
	    concurrency: number;
	    timeoutMs: number;
	
	    static createFrom(source: any = {}) {
	        return new ProxyBrowserProbeRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.urls = source["urls"];
	        this.concurrency = source["concurrency"];
	        this.timeoutMs = source["timeoutMs"];
	    }
	}
	export class ProxyBrowserProbeResult {
	    proxyId: string;
	    ok: boolean;
	    totalMs: number;
	    averageMs: number;
	    p95Ms: number;
	    bytes: number;
	    completed: number;
	    failed: number;
	    concurrency: number;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyBrowserProbeResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.ok = source["ok"];
	        this.totalMs = source["totalMs"];
	        this.averageMs = source["averageMs"];
	        this.p95Ms = source["p95Ms"];
	        this.bytes = source["bytes"];
	        this.completed = source["completed"];
	        this.failed = source["failed"];
	        this.concurrency = source["concurrency"];
	        this.error = source["error"];
	    }
	}
	export class ProxyIPHealthResult {
	    proxyId: string;
	    ok: boolean;
	    source: string;
	    error: string;
	    ip: string;
	    fraudScore: number;
	    isResidential: boolean;
	    isBroadcast: boolean;
	    country: string;
	    region: string;
	    city: string;
	    asOrganization: string;
	    rawData: Record<string, any>;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyIPHealthResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.ok = source["ok"];
	        this.source = source["source"];
	        this.error = source["error"];
	        this.ip = source["ip"];
	        this.fraudScore = source["fraudScore"];
	        this.isResidential = source["isResidential"];
	        this.isBroadcast = source["isBroadcast"];
	        this.country = source["country"];
	        this.region = source["region"];
	        this.city = source["city"];
	        this.asOrganization = source["asOrganization"];
	        this.rawData = source["rawData"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class ProxyLocationOption {
	    label: string;
	    timezone: string;
	    lang: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyLocationOption(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.label = source["label"];
	        this.timezone = source["timezone"];
	        this.lang = source["lang"];
	    }
	}
	export class ProxyLocationResolveResult {
	    proxyId: string;
	    ok: boolean;
	    auto: boolean;
	    source: string;
	    error: string;
	    ip: string;
	    country: string;
	    region: string;
	    city: string;
	    timezone: string;
	    timezoneSource: string;
	    lang: string;
	    health?: ProxyIPHealthResult;
	    alternates?: ProxyLocationOption[];
	    resolvedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyLocationResolveResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.ok = source["ok"];
	        this.auto = source["auto"];
	        this.source = source["source"];
	        this.error = source["error"];
	        this.ip = source["ip"];
	        this.country = source["country"];
	        this.region = source["region"];
	        this.city = source["city"];
	        this.timezone = source["timezone"];
	        this.timezoneSource = source["timezoneSource"];
	        this.lang = source["lang"];
	        this.health = this.convertValues(source["health"], ProxyIPHealthResult);
	        this.alternates = this.convertValues(source["alternates"], ProxyLocationOption);
	        this.resolvedAt = source["resolvedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ProxyMissingCleanupSkip {
	    proxyId: string;
	    proxyName: string;
	    sourceId: string;
	    reason: string;
	    detail: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyMissingCleanupSkip(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.proxyName = source["proxyName"];
	        this.sourceId = source["sourceId"];
	        this.reason = source["reason"];
	        this.detail = source["detail"];
	    }
	}
	export class ProxyMissingCleanupResult {
	    sourceId: string;
	    scanned: number;
	    deletable: number;
	    deleted: number;
	    skipped: ProxyMissingCleanupSkip[];
	    dryRun: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ProxyMissingCleanupResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourceId = source["sourceId"];
	        this.scanned = source["scanned"];
	        this.deletable = source["deletable"];
	        this.deleted = source["deleted"];
	        this.skipped = this.convertValues(source["skipped"], ProxyMissingCleanupSkip);
	        this.dryRun = source["dryRun"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class ProxyReferenceHealReport {
	    profileBindingsCleared: number;
	    fetchProxiesCleared: number;
	    profileGroupsCleared: number;
	
	    static createFrom(source: any = {}) {
	        return new ProxyReferenceHealReport(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileBindingsCleared = source["profileBindingsCleared"];
	        this.fetchProxiesCleared = source["fetchProxiesCleared"];
	        this.profileGroupsCleared = source["profileGroupsCleared"];
	    }
	}
	export class ProxyRefreshPair {
	    oldName: string;
	    newName: string;
	    match: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyRefreshPair(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.oldName = source["oldName"];
	        this.newName = source["newName"];
	        this.match = source["match"];
	    }
	}
	export class ProxySourceRefreshResult {
	    sourceId: string;
	    sourceUrl: string;
	    fetched: number;
	    nameMatched: number;
	    countryMatched: number;
	    endpointMatched: number;
	    added: number;
	    pairs?: ProxyRefreshPair[];
	    markedMissing: number;
	    total: number;
	
	    static createFrom(source: any = {}) {
	        return new ProxySourceRefreshResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourceId = source["sourceId"];
	        this.sourceUrl = source["sourceUrl"];
	        this.fetched = source["fetched"];
	        this.nameMatched = source["nameMatched"];
	        this.countryMatched = source["countryMatched"];
	        this.endpointMatched = source["endpointMatched"];
	        this.added = source["added"];
	        this.pairs = this.convertValues(source["pairs"], ProxyRefreshPair);
	        this.markedMissing = source["markedMissing"];
	        this.total = source["total"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ProxyTestResult {
	    proxyId: string;
	    ok: boolean;
	    latencyMs: number;
	    engine: string;
	    error: string;
	    fingerprint: string;
	    testedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyTestResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.ok = source["ok"];
	        this.latencyMs = source["latencyMs"];
	        this.engine = source["engine"];
	        this.error = source["error"];
	        this.fingerprint = source["fingerprint"];
	        this.testedAt = source["testedAt"];
	    }
	}
	export class ProxyValidationResult {
	    supported: boolean;
	    errorMsg: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyValidationResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.supported = source["supported"];
	        this.errorMsg = source["errorMsg"];
	    }
	}
	export class SnapshotInfo {
	    snapshotId: string;
	    profileId: string;
	    name: string;
	    sizeMB: number;
	    createdAt: string;
	    filePath?: string;
	    coreId?: string;
	    fingerprintArgs?: string[];
	    launchArgs?: string[];
	    proxyId?: string;
	    proxyConfig?: string;
	    proxyMode?: string;
	
	    static createFrom(source: any = {}) {
	        return new SnapshotInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.snapshotId = source["snapshotId"];
	        this.profileId = source["profileId"];
	        this.name = source["name"];
	        this.sizeMB = source["sizeMB"];
	        this.createdAt = source["createdAt"];
	        this.filePath = source["filePath"];
	        this.coreId = source["coreId"];
	        this.fingerprintArgs = source["fingerprintArgs"];
	        this.launchArgs = source["launchArgs"];
	        this.proxyId = source["proxyId"];
	        this.proxyConfig = source["proxyConfig"];
	        this.proxyMode = source["proxyMode"];
	    }
	}
	export class SystemBrowserOption {
	    id: string;
	    name: string;
	    command: string;
	
	    static createFrom(source: any = {}) {
	        return new SystemBrowserOption(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.command = source["command"];
	    }
	}
	export class TrashProfileItem {
	    profileId: string;
	    profileName: string;
	    userDataDir: string;
	    coreId: string;
	    restoreLastSession: string;
	    fingerprintArgs: string[];
	    proxyMode: string;
	    proxyId: string;
	    proxyConfig: string;
	    proxyGroupName: string;
	    proxyBindSourceId: string;
	    proxyBindSourceUrl: string;
	    proxyBindName: string;
	    proxyBindUpdatedAt: string;
	    proxyBindError: string;
	    memoryLimitMb: number;
	    launchArgs: string[];
	    lastLaunchArgs: string[];
	    tags: string[];
	    keywords: string[];
	    groupId: string;
	    windowMarkerCode?: string;
	    running: boolean;
	    pid: number;
	    runtimeWarning: string;
	    lastError: string;
	    createdAt: string;
	    updatedAt: string;
	    deletedAt: string;
	    lastStartAt: string;
	    lastStopAt: string;
	    diskSizeBytes: number;
	
	    static createFrom(source: any = {}) {
	        return new TrashProfileItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileId = source["profileId"];
	        this.profileName = source["profileName"];
	        this.userDataDir = source["userDataDir"];
	        this.coreId = source["coreId"];
	        this.restoreLastSession = source["restoreLastSession"];
	        this.fingerprintArgs = source["fingerprintArgs"];
	        this.proxyMode = source["proxyMode"];
	        this.proxyId = source["proxyId"];
	        this.proxyConfig = source["proxyConfig"];
	        this.proxyGroupName = source["proxyGroupName"];
	        this.proxyBindSourceId = source["proxyBindSourceId"];
	        this.proxyBindSourceUrl = source["proxyBindSourceUrl"];
	        this.proxyBindName = source["proxyBindName"];
	        this.proxyBindUpdatedAt = source["proxyBindUpdatedAt"];
	        this.proxyBindError = source["proxyBindError"];
	        this.memoryLimitMb = source["memoryLimitMb"];
	        this.launchArgs = source["launchArgs"];
	        this.lastLaunchArgs = source["lastLaunchArgs"];
	        this.tags = source["tags"];
	        this.keywords = source["keywords"];
	        this.groupId = source["groupId"];
	        this.windowMarkerCode = source["windowMarkerCode"];
	        this.running = source["running"];
	        this.pid = source["pid"];
	        this.runtimeWarning = source["runtimeWarning"];
	        this.lastError = source["lastError"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	        this.deletedAt = source["deletedAt"];
	        this.lastStartAt = source["lastStartAt"];
	        this.lastStopAt = source["lastStopAt"];
	        this.diskSizeBytes = source["diskSizeBytes"];
	    }
	}
	export class UpdatePendingInfo {
	    version: string;
	    installerPath: string;
	    pid: number;
	    createdAt: string;
	    missing: boolean;
	
	    static createFrom(source: any = {}) {
	        return new UpdatePendingInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.installerPath = source["installerPath"];
	        this.pid = source["pid"];
	        this.createdAt = source["createdAt"];
	        this.missing = source["missing"];
	    }
	}

}

export namespace backup {
	
	export class ManifestEntry {
	    id: string;
	    category: string;
	    entryType: string;
	    required: boolean;
	    coreId?: string;
	    archivePath: string;
	    fileCount?: number;
	    byteSize?: number;
	    sha256?: string;
	    description?: string;
	
	    static createFrom(source: any = {}) {
	        return new ManifestEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.category = source["category"];
	        this.entryType = source["entryType"];
	        this.required = source["required"];
	        this.coreId = source["coreId"];
	        this.archivePath = source["archivePath"];
	        this.fileCount = source["fileCount"];
	        this.byteSize = source["byteSize"];
	        this.sha256 = source["sha256"];
	        this.description = source["description"];
	    }
	}
	export class ManifestAppInfo {
	    name: string;
	    version: string;
	
	    static createFrom(source: any = {}) {
	        return new ManifestAppInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.version = source["version"];
	    }
	}
	export class Manifest {
	    format: string;
	    manifestVersion: number;
	    createdAt: string;
	    app: ManifestAppInfo;
	    entries: ManifestEntry[];
	
	    static createFrom(source: any = {}) {
	        return new Manifest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.format = source["format"];
	        this.manifestVersion = source["manifestVersion"];
	        this.createdAt = source["createdAt"];
	        this.app = this.convertValues(source["app"], ManifestAppInfo);
	        this.entries = this.convertValues(source["entries"], ManifestEntry);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class ScopeEntry {
	    id: string;
	    category: string;
	    entryType: string;
	    required: boolean;
	    coreId?: string;
	    sourcePath: string;
	    archivePath: string;
	    exists: boolean;
	    description?: string;
	
	    static createFrom(source: any = {}) {
	        return new ScopeEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.category = source["category"];
	        this.entryType = source["entryType"];
	        this.required = source["required"];
	        this.coreId = source["coreId"];
	        this.sourcePath = source["sourcePath"];
	        this.archivePath = source["archivePath"];
	        this.exists = source["exists"];
	        this.description = source["description"];
	    }
	}
	export class Scope {
	    format: string;
	    manifestVersion: number;
	    appRoot: string;
	    entries: ScopeEntry[];
	
	    static createFrom(source: any = {}) {
	        return new Scope(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.format = source["format"];
	        this.manifestVersion = source["manifestVersion"];
	        this.appRoot = source["appRoot"];
	        this.entries = this.convertValues(source["entries"], ScopeEntry);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace browser {
	
	export class CoreExtendedInfo {
	    coreId: string;
	    chromeVersion: string;
	    instanceCount: number;
	    engineType: string;
	    effectiveEngineType: string;
	    engineSource: string;
	
	    static createFrom(source: any = {}) {
	        return new CoreExtendedInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.coreId = source["coreId"];
	        this.chromeVersion = source["chromeVersion"];
	        this.instanceCount = source["instanceCount"];
	        this.engineType = source["engineType"];
	        this.effectiveEngineType = source["effectiveEngineType"];
	        this.engineSource = source["engineSource"];
	    }
	}
	export class CoreInput {
	    coreId: string;
	    coreName: string;
	    corePath: string;
	    engineType: string;
	    isDefault: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CoreInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.coreId = source["coreId"];
	        this.coreName = source["coreName"];
	        this.corePath = source["corePath"];
	        this.engineType = source["engineType"];
	        this.isDefault = source["isDefault"];
	    }
	}
	export class CoreValidateResult {
	    valid: boolean;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new CoreValidateResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.valid = source["valid"];
	        this.message = source["message"];
	    }
	}
	export class Extension {
	    extensionId: string;
	    name: string;
	    version: string;
	    description: string;
	    iconDataUrl: string;
	    manifestJson: string;
	    sourceUrl: string;
	    installDir: string;
	    installMode: string;
	    packagePath: string;
	    packageHash: string;
	    enabled: boolean;
	    defaultInstall: boolean;
	    installedAt: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new Extension(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.extensionId = source["extensionId"];
	        this.name = source["name"];
	        this.version = source["version"];
	        this.description = source["description"];
	        this.iconDataUrl = source["iconDataUrl"];
	        this.manifestJson = source["manifestJson"];
	        this.sourceUrl = source["sourceUrl"];
	        this.installDir = source["installDir"];
	        this.installMode = source["installMode"];
	        this.packagePath = source["packagePath"];
	        this.packageHash = source["packageHash"];
	        this.enabled = source["enabled"];
	        this.defaultInstall = source["defaultInstall"];
	        this.installedAt = source["installedAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class ExtensionLookupResult {
	    extensionId: string;
	    name: string;
	    version: string;
	    description: string;
	    storeUrl: string;
	    installable: boolean;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new ExtensionLookupResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.extensionId = source["extensionId"];
	        this.name = source["name"];
	        this.version = source["version"];
	        this.description = source["description"];
	        this.storeUrl = source["storeUrl"];
	        this.installable = source["installable"];
	        this.message = source["message"];
	    }
	}
	export class Group {
	    groupId: string;
	    groupName: string;
	    parentId: string;
	    sortOrder: number;
	    createdAt: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new Group(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.groupId = source["groupId"];
	        this.groupName = source["groupName"];
	        this.parentId = source["parentId"];
	        this.sortOrder = source["sortOrder"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class GroupInput {
	    groupName: string;
	    parentId: string;
	    sortOrder: number;
	
	    static createFrom(source: any = {}) {
	        return new GroupInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.groupName = source["groupName"];
	        this.parentId = source["parentId"];
	        this.sortOrder = source["sortOrder"];
	    }
	}
	export class GroupWithCount {
	    groupId: string;
	    groupName: string;
	    parentId: string;
	    sortOrder: number;
	    createdAt: string;
	    updatedAt: string;
	    instanceCount: number;
	
	    static createFrom(source: any = {}) {
	        return new GroupWithCount(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.groupId = source["groupId"];
	        this.groupName = source["groupName"];
	        this.parentId = source["parentId"];
	        this.sortOrder = source["sortOrder"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	        this.instanceCount = source["instanceCount"];
	    }
	}
	export class Profile {
	    profileId: string;
	    profileName: string;
	    userDataDir: string;
	    coreId: string;
	    restoreLastSession: string;
	    fingerprintArgs: string[];
	    proxyMode: string;
	    proxyId: string;
	    proxyConfig: string;
	    proxyGroupName: string;
	    proxyBindSourceId: string;
	    proxyBindSourceUrl: string;
	    proxyBindName: string;
	    proxyBindUpdatedAt: string;
	    proxyBindError: string;
	    memoryLimitMb: number;
	    launchArgs: string[];
	    lastLaunchArgs: string[];
	    tags: string[];
	    keywords: string[];
	    groupId: string;
	    windowMarkerCode?: string;
	    running: boolean;
	    pid: number;
	    runtimeWarning: string;
	    lastError: string;
	    createdAt: string;
	    updatedAt: string;
	    deletedAt: string;
	    lastStartAt: string;
	    lastStopAt: string;
	
	    static createFrom(source: any = {}) {
	        return new Profile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileId = source["profileId"];
	        this.profileName = source["profileName"];
	        this.userDataDir = source["userDataDir"];
	        this.coreId = source["coreId"];
	        this.restoreLastSession = source["restoreLastSession"];
	        this.fingerprintArgs = source["fingerprintArgs"];
	        this.proxyMode = source["proxyMode"];
	        this.proxyId = source["proxyId"];
	        this.proxyConfig = source["proxyConfig"];
	        this.proxyGroupName = source["proxyGroupName"];
	        this.proxyBindSourceId = source["proxyBindSourceId"];
	        this.proxyBindSourceUrl = source["proxyBindSourceUrl"];
	        this.proxyBindName = source["proxyBindName"];
	        this.proxyBindUpdatedAt = source["proxyBindUpdatedAt"];
	        this.proxyBindError = source["proxyBindError"];
	        this.memoryLimitMb = source["memoryLimitMb"];
	        this.launchArgs = source["launchArgs"];
	        this.lastLaunchArgs = source["lastLaunchArgs"];
	        this.tags = source["tags"];
	        this.keywords = source["keywords"];
	        this.groupId = source["groupId"];
	        this.windowMarkerCode = source["windowMarkerCode"];
	        this.running = source["running"];
	        this.pid = source["pid"];
	        this.runtimeWarning = source["runtimeWarning"];
	        this.lastError = source["lastError"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	        this.deletedAt = source["deletedAt"];
	        this.lastStartAt = source["lastStartAt"];
	        this.lastStopAt = source["lastStopAt"];
	    }
	}
	export class ProfileCopyOptions {
	    mode: string;
	    automationTargets: string[];
	
	    static createFrom(source: any = {}) {
	        return new ProfileCopyOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.mode = source["mode"];
	        this.automationTargets = source["automationTargets"];
	    }
	}
	export class ProfileExtensionSettings {
	    profileId: string;
	    configured: boolean;
	    extensionIds: string[];
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfileExtensionSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileId = source["profileId"];
	        this.configured = source["configured"];
	        this.extensionIds = source["extensionIds"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class ProfileInput {
	    profileName: string;
	    userDataDir: string;
	    coreId: string;
	    restoreLastSession: string;
	    fingerprintArgs: string[];
	    proxyMode: string;
	    proxyId: string;
	    proxyConfig: string;
	    proxyGroupName: string;
	    memoryLimitMb: number;
	    launchArgs: string[];
	    tags: string[];
	    keywords: string[];
	    groupId: string;
	
	    static createFrom(source: any = {}) {
	        return new ProfileInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.profileName = source["profileName"];
	        this.userDataDir = source["userDataDir"];
	        this.coreId = source["coreId"];
	        this.restoreLastSession = source["restoreLastSession"];
	        this.fingerprintArgs = source["fingerprintArgs"];
	        this.proxyMode = source["proxyMode"];
	        this.proxyId = source["proxyId"];
	        this.proxyConfig = source["proxyConfig"];
	        this.proxyGroupName = source["proxyGroupName"];
	        this.memoryLimitMb = source["memoryLimitMb"];
	        this.launchArgs = source["launchArgs"];
	        this.tags = source["tags"];
	        this.keywords = source["keywords"];
	        this.groupId = source["groupId"];
	    }
	}
	export class Settings {
	    userDataRoot: string;
	    defaultFingerprintArgs: string[];
	    defaultLaunchArgs: string[];
	    defaultStartUrls: string[];
	    restoreLastSession: boolean;
	    autoSyncDisplayScale: boolean;
	    maxConcurrentInstances: number;
	    bridgeCustomDns: string;
	    fingerprintCheckUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new Settings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.userDataRoot = source["userDataRoot"];
	        this.defaultFingerprintArgs = source["defaultFingerprintArgs"];
	        this.defaultLaunchArgs = source["defaultLaunchArgs"];
	        this.defaultStartUrls = source["defaultStartUrls"];
	        this.restoreLastSession = source["restoreLastSession"];
	        this.autoSyncDisplayScale = source["autoSyncDisplayScale"];
	        this.maxConcurrentInstances = source["maxConcurrentInstances"];
	        this.bridgeCustomDns = source["bridgeCustomDns"];
	        this.fingerprintCheckUrl = source["fingerprintCheckUrl"];
	    }
	}

}

export namespace config {
	
	export class BrowserBookmark {
	    name: string;
	    url: string;
	    openOnStart: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BrowserBookmark(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.url = source["url"];
	        this.openOnStart = source["openOnStart"];
	    }
	}
	export class BrowserCore {
	    coreId: string;
	    coreName: string;
	    corePath: string;
	    engineType?: string;
	    isDefault: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BrowserCore(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.coreId = source["coreId"];
	        this.coreName = source["coreName"];
	        this.corePath = source["corePath"];
	        this.engineType = source["engineType"];
	        this.isDefault = source["isDefault"];
	    }
	}
	export class BrowserProxy {
	    proxyId: string;
	    proxyName: string;
	    proxyConfig: string;
	    dnsServers?: string;
	    groupName?: string;
	    sortOrder?: number;
	    sourceId?: string;
	    sourceUrl?: string;
	    sourceNamePrefix?: string;
	    sourceAutoRefresh?: boolean;
	    sourceRefreshIntervalM?: number;
	    sourceLastRefreshAt?: string;
	    sourceFetchProxyId?: string;
	    sourceLastRefreshError?: string;
	    sourceMissing?: boolean;
	    sourceMissingSince?: string;
	    lastLatencyMs: number;
	    lastTestOk: boolean;
	    lastTestedAt: string;
	    lastTestEngine?: string;
	    speedTestFingerprint: string;
	    lastIPHealthJson?: string;
	
	    static createFrom(source: any = {}) {
	        return new BrowserProxy(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.proxyName = source["proxyName"];
	        this.proxyConfig = source["proxyConfig"];
	        this.dnsServers = source["dnsServers"];
	        this.groupName = source["groupName"];
	        this.sortOrder = source["sortOrder"];
	        this.sourceId = source["sourceId"];
	        this.sourceUrl = source["sourceUrl"];
	        this.sourceNamePrefix = source["sourceNamePrefix"];
	        this.sourceAutoRefresh = source["sourceAutoRefresh"];
	        this.sourceRefreshIntervalM = source["sourceRefreshIntervalM"];
	        this.sourceLastRefreshAt = source["sourceLastRefreshAt"];
	        this.sourceFetchProxyId = source["sourceFetchProxyId"];
	        this.sourceLastRefreshError = source["sourceLastRefreshError"];
	        this.sourceMissing = source["sourceMissing"];
	        this.sourceMissingSince = source["sourceMissingSince"];
	        this.lastLatencyMs = source["lastLatencyMs"];
	        this.lastTestOk = source["lastTestOk"];
	        this.lastTestedAt = source["lastTestedAt"];
	        this.lastTestEngine = source["lastTestEngine"];
	        this.speedTestFingerprint = source["speedTestFingerprint"];
	        this.lastIPHealthJson = source["lastIPHealthJson"];
	    }
	}
	export class ExternalURLRule {
	    domain: string;
	    targetType: string;
	    targetId: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ExternalURLRule(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.domain = source["domain"];
	        this.targetType = source["targetType"];
	        this.targetId = source["targetId"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class ProxyCheckTarget {
	    id: string;
	    name: string;
	    type: string;
	    url: string;
	    parser?: string;
	    timeoutMs?: number;
	    expectedStatus?: number[];
	
	    static createFrom(source: any = {}) {
	        return new ProxyCheckTarget(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.type = source["type"];
	        this.url = source["url"];
	        this.parser = source["parser"];
	        this.timeoutMs = source["timeoutMs"];
	        this.expectedStatus = source["expectedStatus"];
	    }
	}
	export class ProxyCheckConfig {
	    speedIntervalMinutes: number;
	    bridgeStartTimeoutMs: number;
	    failureRetryMinutes: number;
	    speedConcurrency: number;
	    speedTargetId: string;
	    ipHealthTargetId: string;
	    targets: ProxyCheckTarget[];
	
	    static createFrom(source: any = {}) {
	        return new ProxyCheckConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.speedIntervalMinutes = source["speedIntervalMinutes"];
	        this.bridgeStartTimeoutMs = source["bridgeStartTimeoutMs"];
	        this.failureRetryMinutes = source["failureRetryMinutes"];
	        this.speedConcurrency = source["speedConcurrency"];
	        this.speedTargetId = source["speedTargetId"];
	        this.ipHealthTargetId = source["ipHealthTargetId"];
	        this.targets = this.convertValues(source["targets"], ProxyCheckTarget);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class SourceAlignPair {
	    oldName: string;
	    newName: string;
	    match: string;
	
	    static createFrom(source: any = {}) {
	        return new SourceAlignPair(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.oldName = source["oldName"];
	        this.newName = source["newName"];
	        this.match = source["match"];
	    }
	}
	export class SourceAlignRecord {
	    at: string;
	    mode: string;
	    pairs?: SourceAlignPair[];
	    added: number;
	    keptMissing: number;
	
	    static createFrom(source: any = {}) {
	        return new SourceAlignRecord(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.at = source["at"];
	        this.mode = source["mode"];
	        this.pairs = this.convertValues(source["pairs"], SourceAlignPair);
	        this.added = source["added"];
	        this.keptMissing = source["keptMissing"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace logger {
	
	export class MemoryLogEntry {
	    time: string;
	    level: string;
	    component: string;
	    message: string;
	    fields?: Record<string, any>;
	
	    static createFrom(source: any = {}) {
	        return new MemoryLogEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.time = source["time"];
	        this.level = source["level"];
	        this.component = source["component"];
	        this.message = source["message"];
	        this.fields = source["fields"];
	    }
	}

}

export namespace proxy {
	
	export class DnsDiagnosticSummary {
	    hasConfig: boolean;
	    sourceFormat: string;
	    enhancedMode: string;
	    nameserverCount: number;
	    fallbackCount: number;
	    proxyServerNameserverCount: number;
	    unsupported: string[];
	
	    static createFrom(source: any = {}) {
	        return new DnsDiagnosticSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hasConfig = source["hasConfig"];
	        this.sourceFormat = source["sourceFormat"];
	        this.enhancedMode = source["enhancedMode"];
	        this.nameserverCount = source["nameserverCount"];
	        this.fallbackCount = source["fallbackCount"];
	        this.proxyServerNameserverCount = source["proxyServerNameserverCount"];
	        this.unsupported = source["unsupported"];
	    }
	}
	export class ProxyRuntimeDiagnostic {
	    workDir: string;
	    configPath: string;
	    stderrPath: string;
	    logPath: string;
	    errorPath: string;
	    recentLogs: Record<string, string>;
	    bridgeAlive: boolean;
	    bridgePort: number;
	    lastError: string;
	
	    static createFrom(source: any = {}) {
	        return new ProxyRuntimeDiagnostic(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.workDir = source["workDir"];
	        this.configPath = source["configPath"];
	        this.stderrPath = source["stderrPath"];
	        this.logPath = source["logPath"];
	        this.errorPath = source["errorPath"];
	        this.recentLogs = source["recentLogs"];
	        this.bridgeAlive = source["bridgeAlive"];
	        this.bridgePort = source["bridgePort"];
	        this.lastError = source["lastError"];
	    }
	}
	export class ProxyBuildDiagnostic {
	    proxyId: string;
	    proxyName: string;
	    found: boolean;
	    ok: boolean;
	    engine: string;
	    nodeKey: string;
	    rawConfigMasked: string;
	    dnsServers: string;
	    dnsSummary: DnsDiagnosticSummary;
	    standardProxy: string;
	    outbounds: any[];
	    routes: any[];
	    inbound: Record<string, any>;
	    outbound: Record<string, any>;
	    runtime: ProxyRuntimeDiagnostic;
	    errors: string[];
	
	    static createFrom(source: any = {}) {
	        return new ProxyBuildDiagnostic(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.proxyId = source["proxyId"];
	        this.proxyName = source["proxyName"];
	        this.found = source["found"];
	        this.ok = source["ok"];
	        this.engine = source["engine"];
	        this.nodeKey = source["nodeKey"];
	        this.rawConfigMasked = source["rawConfigMasked"];
	        this.dnsServers = source["dnsServers"];
	        this.dnsSummary = this.convertValues(source["dnsSummary"], DnsDiagnosticSummary);
	        this.standardProxy = source["standardProxy"];
	        this.outbounds = source["outbounds"];
	        this.routes = source["routes"];
	        this.inbound = source["inbound"];
	        this.outbound = source["outbound"];
	        this.runtime = this.convertValues(source["runtime"], ProxyRuntimeDiagnostic);
	        this.errors = source["errors"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

