import type { ModelRouting } from './media-routing.js'

const prompt = '{{prompt}}'
const model = '{{model}}'

export const MEDIA_PRESETS = {
  seedream: {
    version: 1,
    image: {
      create: 'images/generations',
      body: {
        model,
        prompt,
        image: '{{referenceInput}}',
        size: '{{params.size}}',
        output_format: '{{params.format}}',
        watermark: '{{params.watermark}}',
      },
      maxImages: 4,
      output: { url: 'data.*.url', base64: 'data.*.b64_json' },
      parameters: [
        { key: 'size', label: '输出尺寸', choices: ['2K', '4K'] },
        { key: 'format', label: '输出格式', choices: ['png', 'jpeg'] },
        {
          key: 'watermark',
          label: '水印',
          choices: ['true', 'false'],
          type: 'boolean',
        },
      ],
    },
  },
  seedance: {
    version: 1,
    video: {
      create: 'contents/generations/tasks',
      body: {
        model,
        content: [
          { type: 'text', text: prompt },
          {
            $if: 'firstFrame',
            type: 'image_url',
            image_url: { url: '{{firstFrame}}' },
            role: 'first_frame',
          },
          {
            $if: 'lastFrame',
            type: 'image_url',
            image_url: { url: '{{lastFrame}}' },
            role: 'last_frame',
          },
        ],
        ratio: '{{params.ratio}}',
        duration: '{{params.duration}}',
        resolution: '{{params.resolution}}',
        generate_audio: '{{params.sound}}',
      },
      imageSlots: 'frames',
      maxImages: 2,
      task: {
        id: 'id',
        status: 'status',
        query: 'contents/generations/tasks',
        pending: ['queued', 'running'],
        succeeded: ['succeeded'],
      },
      output: { url: 'content.video_url' },
      parameters: [
        {
          key: 'ratio',
          label: '画面比例',
          choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        },
        {
          key: 'duration',
          label: '时长（秒）',
          choices: ['5', '6', '8', '10', '12'],
          type: 'number',
        },
        {
          key: 'resolution',
          label: '分辨率',
          choices: ['480p', '720p', '1080p'],
        },
        {
          key: 'sound',
          label: '生成声音',
          choices: ['true', 'false'],
          type: 'boolean',
        },
      ],
    },
  },
  klingImage: {
    version: 1,
    image: {
      create: 'v1/images/generations',
      body: {
        model_name: model,
        prompt,
        image: '{{firstFrame}}',
        aspect_ratio: '{{params.ratio}}',
      },
      imageEncoding: 'base64',
      imageTypes: ['image/png', 'image/jpeg'],
      maxImages: 1,
      task: {
        id: 'data.task_id',
        status: 'data.task_status',
        query: 'v1/images/generations',
        pending: ['submitted', 'processing'],
        succeeded: ['succeed'],
      },
      output: { url: 'data.task_result.images.*.url' },
      errorCode: 'code',
      successCode: 0,
      requestId: 'request_id',
      parameters: [
        { key: 'ratio', label: '画面比例', choices: ['16:9', '9:16', '1:1'] },
      ],
    },
  },
  klingVideo: {
    version: 1,
    video: {
      create: 'v1/videos/text2video',
      withImages: 'v1/videos/image2video',
      body: {
        model_name: model,
        prompt,
        image: '{{firstFrame}}',
        image_tail: '{{lastFrame}}',
        duration: '{{params.duration}}',
        mode: '{{params.mode}}',
        sound: '{{params.sound}}',
        aspect_ratio: '{{textParams.ratio}}',
      },
      imageEncoding: 'base64',
      imageTypes: ['image/png', 'image/jpeg'],
      imageSlots: 'frames',
      maxImages: 2,
      task: {
        id: 'data.task_id',
        status: 'data.task_status',
        query: 'v1/videos/text2video',
        queryWithImages: 'v1/videos/image2video',
        pending: ['submitted', 'processing'],
        succeeded: ['succeed'],
      },
      output: { url: 'data.task_result.videos.0.url' },
      errorCode: 'code',
      successCode: 0,
      requestId: 'request_id',
      parameters: [
        { key: 'duration', label: '时长（秒）', choices: ['5', '10'] },
        {
          key: 'ratio',
          label: '文生视频比例',
          choices: ['16:9', '9:16', '1:1'],
        },
        { key: 'mode', label: '生成模式', choices: ['std', 'pro'] },
        { key: 'sound', label: '生成声音', choices: ['on', 'off'] },
      ],
    },
  },
} as const satisfies Record<string, ModelRouting>
