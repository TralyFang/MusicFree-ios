import {
    StorageKeys,
    internalSerializeKey,
    supportLocalMediaType,
} from "@/constants/commonConst";
import pathConst from "@/constants/pathConst";
import { IBasicMeta } from "@/native/mp3Util";
import {
    getFileName,
    pathExists,
    stripFileScheme,
} from "@/utils/fileUtils.ts";
import { patchMediaExtra, getMediaExtraProperty } from "@/utils/mediaExtra";
import {
    getLocalPath,
    isSameMediaItem,
} from "@/utils/mediaUtils";
import PersistStatus from "@/utils/persistStatus";
import StateMapper from "@/utils/stateMapper";
import { getStorage, setStorage } from "@/utils/storage";
import CryptoJs from "crypto-js";
import mp3Util from "@/native/mp3Util";
import { nanoid } from "nanoid";
import { useEffect, useState } from "react";
import { ReadDirItem, readDir, unlink } from "react-native-fs";

let localSheet: IMusic.IMusicItem[] = [];
const localSheetStateMapper = new StateMapper(() => localSheet);

export async function setup() {
    const sheet = await getStorage(StorageKeys.LocalMusicSheet);
    if (sheet) {
        localSheet = sheet;
        // 只做路径归一化与按文件名反查修复，不再因误判而删除本地歌单记录
        await migrateLocalPaths(localSheet);
    } else {
        await setStorage(StorageKeys.LocalMusicSheet, []);
    }
    localSheetStateMapper.notify();
    // 异步回填老数据的专辑/歌手/时长，不阻塞启动
    backfillLocalMeta().catch(() => {});
}

/** 批量读取本地音频元数据；原生模块不可用时静默降级为空 */
async function readMediaMetas(paths: string[]): Promise<IBasicMeta[]> {
    if (!mp3Util?.getMediaMeta || paths.length === 0) {
        return paths.map(() => ({}));
    }
    try {
        const metas = await mp3Util.getMediaMeta(paths.map(stripFileScheme));
        if (!Array.isArray(metas)) {
            return paths.map(() => ({}));
        }
        return paths.map((_, index) => metas[index] ?? {});
    } catch {
        return paths.map(() => ({}));
    }
}

/** 为已收录但缺少专辑名的本地音乐回填元数据（仅执行一次） */
async function backfillLocalMeta() {
    if (!mp3Util?.getMediaMeta || PersistStatus.get("local.metaBackfilled")) {
        return;
    }
    const missing = localSheet.filter(mi => {
        const localPath = getLocalPath(mi);
        return (
            localPath &&
            !localPath.startsWith("content://") &&
            (!mi.album || mi.album === "未知专辑")
        );
    });
    let changed = false;
    for (let i = 0; i < missing.length; i += groupNum) {
        const batch = missing.slice(i, i + groupNum);
        const metas = await readMediaMetas(
            batch.map(mi => getLocalPath(mi) as string),
        );
        batch.forEach((mi, index) => {
            const meta = metas[index];
            if (!meta) {
                return;
            }
            const localPath = getLocalPath(mi);
            const fileName = localPath ? getFileName(localPath, true) : "";
            if (meta.album && mi.album !== meta.album) {
                mi.album = meta.album;
                changed = true;
            }
            if (meta.title && (!mi.title || mi.title === fileName)) {
                mi.title = meta.title;
                changed = true;
            }
            if (meta.artist && (!mi.artist || mi.artist === "未知歌手")) {
                mi.artist = meta.artist;
                changed = true;
            }
            if (!mi.duration && meta.duration) {
                const duration = parseInt(meta.duration, 10) / 1000;
                if (duration > 0) {
                    mi.duration = duration;
                    changed = true;
                }
            }
        });
    }
    if (changed) {
        await saveLocalSheet();
        localSheetStateMapper.notify();
    }
    PersistStatus.set("local.metaBackfilled", true);
}

/** 按下载文件名反查磁盘文件，用于修复 iOS 容器路径变化后的失效记录 */
async function buildLocalFileIndex(): Promise<Map<string, string>> {
    const index = new Map<string, string>();
    for (const folder of [pathConst.downloadMusicPath, pathConst.downloadPath]) {
        let files: ReadDirItem[] = [];
        try {
            files = await readDir(folder);
        } catch {
            continue;
        }
        for (const file of files) {
            if (file.isDirectory() || !localMediaFilter(file.name)) {
                continue;
            }
            const parsed = parseFilename(getFileName(file.path));
            if (parsed?.platform && parsed?.id) {
                const key = `${parsed.platform}@${parsed.id}`;
                if (!index.has(key)) {
                    index.set(key, stripFileScheme(file.path));
                }
            }
        }
    }
    return index;
}

/** 兼容历史数据中带 file:// 的路径，以及重装/恢复后容器 UUID 变化导致的路径失效 */
async function migrateLocalPaths(sheet: IMusic.IMusicItem[]) {
    let changed = false;
    let fileIndex: Map<string, string> | null = null;
    for (const mi of sheet) {
        const rawPath =
            mi[internalSerializeKey]?.localPath ??
            getMediaExtraProperty(mi, "localPath") ??
            mi.url;
        const purePath =
            typeof rawPath === "string" ? stripFileScheme(rawPath) : "";
        let resolvedPath = "";

        if (purePath && (await pathExists(purePath))) {
            resolvedPath = purePath;
        } else {
            if (!fileIndex) {
                fileIndex = await buildLocalFileIndex();
            }
            resolvedPath = fileIndex.get(`${mi.platform}@${mi.id}`) ?? "";
        }

        if (!resolvedPath) {
            continue;
        }
        const needFixStorage =
            mi[internalSerializeKey]?.localPath !== resolvedPath;
        const needFixExtra =
            getMediaExtraProperty(mi, "localPath") !== resolvedPath;
        if (needFixStorage) {
            mi[internalSerializeKey] = {
                ...(mi[internalSerializeKey] ?? {}),
                localPath: resolvedPath,
            };
            changed = true;
        }
        if (needFixExtra) {
            patchMediaExtra(mi, { localPath: resolvedPath, downloaded: true });
        }
    }
    if (changed) {
        await setStorage(StorageKeys.LocalMusicSheet, sheet);
    }
}

export async function addMusic(
    musicItem: IMusic.IMusicItem | IMusic.IMusicItem[],
) {
    if (!Array.isArray(musicItem)) {
        musicItem = [musicItem];
    }
    let newSheet = [...localSheet];
    musicItem.forEach(mi => {
        if (localSheet.findIndex(_ => isSameMediaItem(mi, _)) === -1) {
            newSheet.push(mi);
        }
    });
    await setStorage(StorageKeys.LocalMusicSheet, newSheet);
    localSheet = newSheet;
    localSheetStateMapper.notify();
}

function addMusicDraft(musicItem: IMusic.IMusicItem | IMusic.IMusicItem[]) {
    if (!Array.isArray(musicItem)) {
        musicItem = [musicItem];
    }
    let newSheet = [...localSheet];
    musicItem.forEach(mi => {
        if (localSheet.findIndex(_ => isSameMediaItem(mi, _)) === -1) {
            newSheet.push(mi);
        }
    });
    localSheet = newSheet;
    localSheetStateMapper.notify();
}

async function saveLocalSheet() {
    await setStorage(StorageKeys.LocalMusicSheet, localSheet);
}

export async function removeMusic(
    musicItem: IMusic.IMusicItem,
    deleteOriginalFile = false,
) {
    const idx = localSheet.findIndex(_ => isSameMediaItem(_, musicItem));
    let newSheet = [...localSheet];
    if (idx !== -1) {
        const localMusicItem = localSheet[idx];
        newSheet.splice(idx, 1);
        const localPath =
            getLocalPath(localMusicItem) ?? getLocalPath(musicItem);
        if (deleteOriginalFile && localPath) {
            try {
                await unlink(stripFileScheme(localPath));
            } catch (e: any) {
                if (e.message !== "File does not exist") {
                    throw e;
                }
            }
        }
    }
    localSheet = newSheet;
    localSheetStateMapper.notify();
    saveLocalSheet();
}

function parseFilename(fn: string): Partial<IMusic.IMusicItem> | null {
    const data = fn.slice(0, fn.lastIndexOf(".")).split("@");
    const [platform, id, title, artist] = data;
    if (!platform || !id) {
        return null;
    }
    return {
        id,
        platform: platform,
        title: title ?? "",
        artist: artist ?? "",
    };
}

function localMediaFilter(filename: string) {
    return supportLocalMediaType.some(ext => filename.toLowerCase().endsWith(ext));
}

let importToken: string | null = null;
// 获取本地的文件列表
async function getMusicStats(folderPaths: string[]) {
    const _importToken = nanoid();
    importToken = _importToken;
    const musicList: string[] = [];
    let peek: string | undefined;
    let dirFiles: ReadDirItem[] = [];
    while (folderPaths.length !== 0) {
        if (importToken !== _importToken) {
            throw new Error("Import Broken");
        }
        peek = folderPaths.shift() as string;
        try {
            dirFiles = await readDir(peek);
        } catch {
            dirFiles = [];
        }

        dirFiles.forEach(item => {
            if (item.isDirectory() && !folderPaths.includes(item.path)) {
                folderPaths.push(item.path);
            } else if (localMediaFilter(item.path)) {
                musicList.push(item.path);
            }
        });
    }

    return { musicList, token: _importToken };
}

function cancelImportLocal() {
    importToken = null;
}

// 导入本地音乐
const groupNum = 25;
async function importLocal(_folderPaths: string[]) {
    const folderPaths = [..._folderPaths.map(it => stripFileScheme(it))];
    const { musicList, token } = await getMusicStats(folderPaths);
    if (token !== importToken) {
        throw new Error("Import Broken");
    }
    // 分组读取音频元数据（ID3 / MP4 tag），一次批量不宜过多
    let metas: IBasicMeta[] = [];
    const groups = Math.ceil(musicList.length / groupNum);
    for (let i = 0; i < groups; ++i) {
        const batch = musicList.slice(i * groupNum, (i + 1) * groupNum);
        metas = metas.concat(await readMediaMetas(batch));
        if (token !== importToken) {
            throw new Error("Import Broken");
        }
    }
    if (token !== importToken) {
        throw new Error("Import Broken");
    }
    const musicItems: IMusic.IMusicItem[] = await Promise.all(
        musicList.map(async (musicPath, index) => {
            let { platform, id, title, artist } =
                parseFilename(getFileName(musicPath, true)) ?? {};
            const meta = metas[index];
            if (!platform || !id) {
                platform = "本地";
                id = CryptoJs.MD5(musicPath).toString(CryptoJs.enc.Hex);
            }
            return {
                id,
                platform,
                title: title ?? meta?.title ?? getFileName(musicPath),
                artist: artist ?? meta?.artist ?? "未知歌手",
                duration: parseInt(meta?.duration ?? "0", 10) / 1000,
                album: meta?.album ?? "未知专辑",
                artwork: "",
                [internalSerializeKey]: {
                    localPath: musicPath,
                },
            } as IMusic.IMusicItem;
        }),
    );
    if (token !== importToken) {
        throw new Error("Import Broken");
    }
    addMusic(musicItems);
}

/** 是否为本地音乐 */
function isLocalMusic(
    musicItem: ICommon.IMediaBase | null,
): IMusic.IMusicItem | undefined {
    return musicItem
        ? localSheet.find(_ => isSameMediaItem(_, musicItem))
        : undefined;
}

/** 状态-是否为本地音乐 */
function useIsLocal(musicItem: IMusic.IMusicItem | null) {
    const localMusicState = localSheetStateMapper.useMappedState();
    const [isLocal, setIsLocal] = useState<boolean>(!!isLocalMusic(musicItem));
    useEffect(() => {
        if (!musicItem) {
            setIsLocal(false);
        } else {
            setIsLocal(!!isLocalMusic(musicItem));
        }
    }, [localMusicState, musicItem]);
    return isLocal;
}

function getMusicList() {
    return localSheet;
}

/** 本地音乐分组维度：下载来源歌单 / 专辑 */
export type LocalMusicGroupBy = "sheet" | "album";
export interface ILocalMusicGroup {
    /** 分组唯一标识：歌单名或专辑名 */
    key: string;
    /** 展示名称 */
    title: string;
    /** 补充说明 */
    subtitle?: string;
    musicList: IMusic.IMusicItem[];
}

/** 未记录来源歌单的分组标题 */
const UNCATEGORIZED_SHEET_TITLE = "未分类";
const UNCATEGORIZED_SHEET_KEY = "__uncategorized__";

function compareText(a: string, b: string) {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** 获取本地音乐记录的下载来源歌单名；无来源（扫描导入/旧数据）返回 null */
export function getLocalSheetName(
    musicItem: IMusic.IMusicItem,
): string | null {
    const sheetName = musicItem?.[internalSerializeKey]?.sheetName;
    if (typeof sheetName !== "string") {
        return null;
    }
    const trimmed = sheetName.trim();
    return trimmed || null;
}

/** 获取与指定本地音乐同来源歌单的所有已收录音乐；无来源歌单时返回 null，保持原有播放列表 */
export function getSheetMusicList(
    musicItem: IMusic.IMusicItem,
): IMusic.IMusicItem[] | null {
    // 传入的可能是歌单/历史中的原始音乐对象，先解析到本地记录以拿到来源歌单名
    const localItem =
        localSheet.find(_ => isSameMediaItem(_, musicItem)) ?? musicItem;
    const sheetName = getLocalSheetName(localItem);
    if (!sheetName) {
        return null;
    }
    const result = localSheet.filter(
        _ => getLocalSheetName(_) === sheetName,
    );
    if (!result.some(_ => isSameMediaItem(_, musicItem))) {
        result.push(musicItem);
    }
    return result.sort((a, b) =>
        compareText(
            getFileName(getLocalPath(a) ?? ""),
            getFileName(getLocalPath(b) ?? ""),
        ),
    );
}

/** 按下载来源歌单或专辑对本地音乐分组 */
export function getLocalMusicGroups(
    musicList: IMusic.IMusicItem[],
    by: LocalMusicGroupBy,
): ILocalMusicGroup[] {
    const map = new Map<string, ILocalMusicGroup>();
    for (const item of musicList) {
        let key: string;
        let title: string;
        if (by === "sheet") {
            const sheetName = getLocalSheetName(item);
            key = sheetName ?? UNCATEGORIZED_SHEET_KEY;
            title = sheetName ?? UNCATEGORIZED_SHEET_TITLE;
        } else {
            key = item.album?.trim() || "未知专辑";
            title = key;
        }
        let group = map.get(key);
        if (!group) {
            group = { key, title, musicList: [] };
            map.set(key, group);
        }
        group.musicList.push(item);
    }

    const unknownTitle =
        by === "sheet" ? UNCATEGORIZED_SHEET_TITLE : "未知专辑";
    return [...map.values()]
        .map(group => ({
            ...group,
            musicList: group.musicList.sort((a, b) =>
                compareText(a.title ?? "", b.title ?? ""),
            ),
        }))
        .sort((a, b) => {
            if (a.title === unknownTitle) {
                return 1;
            }
            if (b.title === unknownTitle) {
                return -1;
            }
            return compareText(a.key, b.key);
        });
}

/**
 * 已下载音乐再次执行下载时，用新的歌曲信息刷新本地记录：
 * 来源歌单名以本次下载来源为准，专辑/歌手/标题/时长取有效的新值。
 * 不影响本地文件与播放路径，返回是否有变更。
 */
export async function updateMusicInfo(
    musicItem: IMusic.IMusicItem,
    sheetName?: string,
): Promise<boolean> {
    const idx = localSheet.findIndex(_ => isSameMediaItem(_, musicItem));
    if (idx === -1) {
        return false;
    }
    const localItem = localSheet[idx];
    let nextItem: IMusic.IMusicItem | null = null;
    const ensureCopy = () => {
        if (!nextItem) {
            nextItem = { ...localItem };
        }
        return nextItem;
    };

    const nextSheetName = sheetName?.trim();
    if (nextSheetName && getLocalSheetName(localItem) !== nextSheetName) {
        const target = ensureCopy();
        target[internalSerializeKey] = {
            ...(localItem[internalSerializeKey] ?? {}),
            sheetName: nextSheetName,
        };
    }
    const nextAlbum = musicItem.album?.trim();
    if (nextAlbum && nextAlbum !== "未知专辑" && nextAlbum !== localItem.album) {
        ensureCopy().album = nextAlbum;
    }
    const nextArtist = musicItem.artist?.trim();
    if (
        nextArtist &&
        nextArtist !== "未知歌手" &&
        nextArtist !== localItem.artist
    ) {
        ensureCopy().artist = nextArtist;
    }
    const nextTitle = musicItem.title?.trim();
    if (nextTitle && nextTitle !== localItem.title) {
        ensureCopy().title = nextTitle;
    }
    if (musicItem.duration && musicItem.duration !== localItem.duration) {
        ensureCopy().duration = musicItem.duration;
    }

    if (!nextItem) {
        return false;
    }
    const updatedItem = nextItem as IMusic.IMusicItem;
    localSheet = localSheet.map((item, index) =>
        index === idx ? updatedItem : item,
    );
    await saveLocalSheet();
    localSheetStateMapper.notify();
    return true;
}

async function updateMusicList(newSheet: IMusic.IMusicItem[]) {
    const _localSheet = [...newSheet];
    try {
        await setStorage(StorageKeys.LocalMusicSheet, _localSheet);
        localSheet = _localSheet;
        localSheetStateMapper.notify();
    } catch {}
}

const LocalMusicSheet = {
    setup,
    addMusic,
    removeMusic,
    addMusicDraft,
    saveLocalSheet,
    importLocal,
    cancelImportLocal,
    isLocalMusic,
    useIsLocal,
    getMusicList,
    useMusicList: localSheetStateMapper.useMappedState,
    updateMusicList,
    getLocalSheetName,
    getSheetMusicList,
    getLocalMusicGroups,
    updateMusicInfo,
};

export default LocalMusicSheet;
