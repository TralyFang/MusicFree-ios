import { getDirectory, getFileName } from "@/utils/fileUtils";
import { getLocalPath } from "@/utils/mediaUtils";
import { pinyin } from "pinyin-pro";

interface ISearchField {
    /** 匹配权重 */
    weight: number;
    /** 原始小写文本 */
    text: string;
    /** 去空白紧凑文本 */
    compact: string;
    /** 全拼（中文转拼音，英文保留） */
    fullPinyin: string;
    /** 拼音首字母 */
    initials: string;
    /** 英文单词首字母缩写 */
    wordInitials: string;
}

const fieldsCache = new WeakMap<IMusic.IMusicItem, ISearchField[]>();

function toPinyinForms(text: string) {
    const full = pinyin(text, { toneType: "none", type: "array" })
        .join("")
        .replace(/[^a-z0-9]/g, "");
    const first = pinyin(text, {
        pattern: "first",
        toneType: "none",
        type: "array",
    })
        .join("")
        .replace(/[^a-z0-9]/g, "");
    return { full, first };
}

function buildField(label: string | undefined, weight: number): ISearchField {
    const text = (label ?? "").toLowerCase();
    const compact = text.replace(/[\s_-]+/g, "");
    const { full, first } = toPinyinForms(compact || text);
    const wordInitials = text
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map(word => word[0])
        .join("");
    return {
        weight,
        text,
        compact,
        fullPinyin: full,
        initials: first,
        wordInitials,
    };
}

/** 获取歌曲的可检索字段（带缓存） */
export function getMusicSearchFields(
    musicItem: IMusic.IMusicItem,
): ISearchField[] {
    const cached = fieldsCache.get(musicItem);
    if (cached) {
        return cached;
    }
    const localPath = getLocalPath(musicItem) ?? "";
    const fileName = localPath ? getFileName(localPath, true) : "";
    const folderPath =
        localPath && !localPath.startsWith("content://")
            ? getDirectory(localPath)
            : "";
    const folderName = folderPath ? getFileName(folderPath) : "";

    const fields = [
        buildField(musicItem.title, 120),
        buildField(fileName, 100),
        buildField(musicItem.artist, 70),
        buildField(musicItem.album, 50),
        buildField(folderName, 30),
        buildField(musicItem.platform, 10),
    ];
    fieldsCache.set(musicItem, fields);
    return fields;
}

function isSubsequence(needle: string, haystack: string) {
    let i = 0;
    for (let j = 0; j < haystack.length && i < needle.length; ++j) {
        if (haystack[j] === needle[i]) {
            ++i;
        }
    }
    return i === needle.length;
}

/** 编辑距离 <= 1 的轻量容错（仅用于较短的英文/拼音词） */
function isFuzzyClose(needle: string, haystack: string) {
    if (Math.abs(needle.length - haystack.length) > 1) {
        return false;
    }
    let i = 0;
    let j = 0;
    let edits = 0;
    while (i < needle.length && j < haystack.length) {
        if (needle[i] === haystack[j]) {
            ++i;
            ++j;
            continue;
        }
        ++edits;
        if (edits > 1) {
            return false;
        }
        if (needle.length > haystack.length) {
            ++i;
        } else if (needle.length < haystack.length) {
            ++j;
        } else {
            ++i;
            ++j;
        }
    }
    return edits + (needle.length - i) + (haystack.length - j) <= 1;
}

function matchToken(token: string, field: ISearchField): number {
    if (field.text === token || field.compact === token) {
        return field.weight * 2;
    }
    if (field.text.startsWith(token) || field.compact.startsWith(token)) {
        return field.weight * 1.6;
    }
    if (field.text.includes(token) || field.compact.includes(token)) {
        return field.weight;
    }
    if (!/^[a-z0-9]+$/.test(token)) {
        return 0;
    }
    if (field.initials === token) {
        return field.weight * 1.5;
    }
    if (
        field.initials.startsWith(token) ||
        field.wordInitials === token ||
        field.wordInitials.startsWith(token)
    ) {
        return field.weight * 1.2;
    }
    if (field.fullPinyin.startsWith(token)) {
        return field.weight * 1.1;
    }
    if (field.fullPinyin.includes(token)) {
        return field.weight * 0.8;
    }
    if (token.length >= 3 && isSubsequence(token, field.fullPinyin)) {
        return field.weight * 0.5;
    }
    if (
        token.length >= 4 &&
        token.length <= 20 &&
        field.fullPinyin.length <= 60 &&
        isFuzzyClose(token, field.fullPinyin)
    ) {
        return field.weight * 0.4;
    }
    return 0;
}

/**
 * 智能搜索：多关键词空格分词（AND），覆盖歌名/文件名/歌手/专辑/文件夹，
 * 支持拼音全拼、首字母与轻度模糊容错，并按匹配度排序。
 */
export function smartSearchMusic(
    query: string,
    musicList: IMusic.IMusicItem[],
): IMusic.IMusicItem[] {
    const tokens = query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
    if (tokens.length === 0) {
        return musicList;
    }
    const scored: Array<{
        item: IMusic.IMusicItem;
        score: number;
        index: number;
    }> = [];
    musicList.forEach((item, index) => {
        const fields = getMusicSearchFields(item);
        let total = 0;
        for (const token of tokens) {
            let best = 0;
            for (const field of fields) {
                const score = matchToken(token, field);
                if (score > best) {
                    best = score;
                }
            }
            if (best === 0) {
                return;
            }
            total += best;
        }
        scored.push({ item, score: total, index });
    });
    return scored
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map(entry => entry.item);
}

export interface ISmartFilterOption {
    label: string;
    count: number;
}

/** 供快捷筛选使用的文件夹 / 专辑选项 */
export function getSmartFilterOptions(musicList: IMusic.IMusicItem[]): {
    folders: ISmartFilterOption[];
    albums: ISmartFilterOption[];
} {
    const folders = new Map<string, number>();
    const albums = new Map<string, number>();
    for (const item of musicList) {
        const localPath = getLocalPath(item);
        if (localPath && !localPath.startsWith("content://")) {
            const folderName = getFileName(getDirectory(localPath));
            if (folderName) {
                folders.set(folderName, (folders.get(folderName) ?? 0) + 1);
            }
        }
        const album = item.album?.trim();
        if (album) {
            albums.set(album, (albums.get(album) ?? 0) + 1);
        }
    }
    const toOptions = (map: Map<string, number>) =>
        [...map.entries()]
            .map(([label, count]) => ({ label, count }))
            .sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
    return {
        folders: toOptions(folders),
        albums: toOptions(albums),
    };
}
