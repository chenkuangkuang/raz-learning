import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import legacy from '@vitejs/plugin-legacy'
import svgLoader from "vite-svg-loader"
import { resolve } from 'path'
import zipPack from "vite-plugin-zip-pack" // make dist.zip file
import {dateFormatter} from "./src/utility";

const timeStringNow = dateFormatter(new Date(), 'yyyy-MM-dd-hh-mm-ss')



// https://vitejs.dev/config/
// Use an absolute base in dev so `/` works locally, while keeping relative assets in builds.
export default defineConfig(({ command }) => ({
    server: {
        host: '0.0.0.0',// 自定义主机名
        port: 2000,// 自定义端口
        https: false,
        proxy: {
            '/dev': {
                // target: 'http://localhost:3000',
                target: 'http://kylebing.cn:3000',
                changeOrigin: true,
                rewrite: (path) => path.replace(/^\/dev/, '/'),
            },
        }
    },
    base: command === 'serve' ? '/' : './',
    build: {
        outDir: 'docs'
    },
    plugins: [
        vue(),
        legacy({
            targets: [
                'defaults',
                'chrome >= 52',
                'safari >= 10',
            ],
            modernPolyfills: true,
            renderLegacyChunks: true,
        }),
        svgLoader(),
        zipPack({
            inDir: 'docs',
            outDir: 'archive',
            outFileName: `vocabulary-${timeStringNow}.zip`,
            pathPrefix: ''
        })
    ],
    resolve: {
        alias: {
            '@': resolve(__dirname, './src'),
            '@/view': resolve(__dirname, './src/views'),
        },
    },

}))
