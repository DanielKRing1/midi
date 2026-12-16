"""Adapter: yt-dlp retrieves one public YouTube audio track; FFmpeg makes browser-safe MP3.
Only runs in the database-free import helper, never in the browser or analysis pipeline.
"""
import json
import pathlib
import subprocess
import sys

import imageio_ffmpeg
import yt_dlp


def main():
    url, directory, node, budget = sys.argv[1:]
    max_pcm_bytes = int(budget)
    destination = pathlib.Path(directory)
    limit = max_pcm_bytes

    def progress(status):
        if status.get('downloaded_bytes', 0) > limit:
            raise ValueError('Audio download exceeds the selected audio budget.')

    opts = {
        'format': 'bestaudio[vcodec=none]', 'noplaylist': True, 'quiet': True, 'no_warnings': True, 'noprogress': True,
        'outtmpl': str(destination / 'source.%(ext)s'), 'cachedir': False,
        'js_runtimes': {'node': {'path': node}}, 'plugin_dirs': [],
        'socket_timeout': 15, 'retries': 1, 'fragment_retries': 1,
        'max_filesize': limit, 'progress_hooks': [progress],
    }
    with yt_dlp.YoutubeDL(opts) as downloader:
        info = downloader.extract_info(url, download=False)
        if info.get('vcodec') != 'none':
            raise ValueError('This source does not provide a separate audio-only stream.')
        duration = info.get('duration')
        if info.get('_type') in ('playlist', 'multi_video') or info.get('is_live') or not duration:
            raise ValueError('Choose a single, non-live video with a known duration.')
        if duration * 44100 * 2 * 4 > max_pcm_bytes:
            raise ValueError("This video exceeds the selected decoded-audio budget. Longer sources need region-only loading.")
        downloader.process_info(info)
        source = pathlib.Path(downloader.prepare_filename(info))
        if not source.is_file():
            raise ValueError('No downloadable audio was returned, or it exceeded the selected budget.')
        if source.stat().st_size > limit:
            raise ValueError('Audio download exceeds the selected audio budget.')
        output = destination / 'audio.mp3'
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-hide_banner', '-loglevel', 'error',
                        '-i', str(source), '-vn', '-ac', '2', '-ar', '44100',
                        '-codec:a', 'libmp3lame', '-b:a', '192k', '-y', str(output)],
                       check=True, timeout=120, stdout=subprocess.DEVNULL)
        print(json.dumps({'name': (info.get('title') or 'YouTube audio')[:160] + '.mp3'}))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(json.dumps({'error': str(error)[-1500:]}))
        sys.exit(1)
