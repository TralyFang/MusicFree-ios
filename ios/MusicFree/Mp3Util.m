#import <React/RCTBridgeModule.h>
#import <AVFoundation/AVFoundation.h>

@interface Mp3Util : NSObject <RCTBridgeModule>
@end

@implementation Mp3Util

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

- (dispatch_queue_t)methodQueue {
    return dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0);
}

RCT_EXPORT_METHOD(getMediaMeta:(NSArray<NSString *> *)fileNames
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
    if (![fileNames isKindOfClass:[NSArray class]]) {
        resolve(@[]);
        return;
    }
    NSMutableArray *metas = [NSMutableArray arrayWithCapacity:fileNames.count];
    for (id fileName in fileNames) {
        NSString *path = [fileName isKindOfClass:[NSString class]] ? fileName : @"";
        NSDictionary *meta = [self readMetaAtPath:path];
        [metas addObject:meta ?: @{}];
    }
    resolve(metas);
}

RCT_EXPORT_METHOD(getBasicMeta:(NSString *)fileName
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
    resolve([self readMetaAtPath:fileName ?: @""] ?: @{});
}

- (NSDictionary<NSString *, id> *)readMetaAtPath:(NSString *)pathString {
    NSString *path = pathString ?: @"";
    if ([path hasPrefix:@"file://"]) {
        path = [[NSURL URLWithString:path] path] ?: [path substringFromIndex:7];
    }
    if (path.length == 0 || ![[NSFileManager defaultManager] fileExistsAtPath:path]) {
        return @{};
    }

    NSURL *url = [NSURL fileURLWithPath:path];
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:nil];
    if (!asset) {
        return @{};
    }

    NSMutableDictionary *meta = [NSMutableDictionary dictionary];
    NSArray<AVMetadataItem *> *items = asset.commonMetadata;
    if (items.count == 0) {
        items = asset.metadata;
    }
    for (AVMetadataItem *item in items) {
        NSString *value = nil;
        if ([item.value isKindOfClass:[NSString class]]) {
            value = (NSString *)item.value;
        } else if ([item.value isKindOfClass:[NSNumber class]]) {
            value = [(NSNumber *)item.value stringValue];
        } else if ([item.value isKindOfClass:[NSData class]]) {
            value = [[NSString alloc] initWithData:(NSData *)item.value encoding:NSUTF8StringEncoding];
        }
        if (value.length == 0) {
            continue;
        }

        NSString *key = nil;
        AVMetadataKey commonKey = item.commonKey;
        if ([commonKey isEqualToString:AVMetadataCommonKeyTitle]) {
            key = @"title";
        } else if ([commonKey isEqualToString:AVMetadataCommonKeyArtist]) {
            key = @"artist";
        } else if ([commonKey isEqualToString:AVMetadataCommonKeyAlbumName]) {
            key = @"album";
        } else if ([commonKey isEqualToString:AVMetadataCommonKeyAuthor] && !meta[@"artist"]) {
            key = @"artist";
        } else {
            NSString *identifier = item.identifier ?: @"";
            if ([identifier isEqualToString:@"ID3/TIT2"] || [identifier isEqualToString:@"©nam"]) {
                key = @"title";
            } else if ([identifier isEqualToString:@"ID3/TPE1"] || [identifier isEqualToString:@"©ART"]) {
                key = @"artist";
            } else if ([identifier isEqualToString:@"ID3/TALB"] || [identifier isEqualToString:@"©alb"]) {
                key = @"album";
            }
        }
        if (key && !meta[key]) {
            meta[key] = value;
        }
    }

    CMTime duration = asset.duration;
    if (CMTIME_IS_VALID(duration) && !CMTIME_IS_INDEFINITE(duration)) {
        NSTimeInterval seconds = CMTimeGetSeconds(duration);
        if (seconds > 0) {
            meta[@"duration"] = [@(round(seconds * 1000)) stringValue];
        }
    }
    return meta;
}

@end
