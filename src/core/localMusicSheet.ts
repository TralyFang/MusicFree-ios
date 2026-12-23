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
import StateMapper from "@/utils/stateMapper";
import { getStorage, setStorage } from "@/utils/storage";
import CryptoJs from "crypto-js";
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
    // 分组请求，不然序列化可能出问题
    let metas: IBasicMeta[] = [];
    const groups = Math.ceil(musicList.length / groupNum);
    for (let i = 0; i < groups; ++i) {
    // todo: 添加 ios metas获取
    //     metas = metas.concat(
    //         await mp3Util.getMediaMeta(
    //             musicList.slice(i * groupNum, (i + 1) * groupNum),
    //         ),
    //     );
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
};

export default LocalMusicSheet;
