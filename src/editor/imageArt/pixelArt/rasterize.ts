import {
    MAX_IMAGE_ART_GRID_SIZE,
    type BinaryImageArt,
    type ImageArtForeground,
} from '../index'

const emptyImageArt = (): BinaryImageArt => ({
    width: 0,
    height: 0,
    pixels: new Uint8Array(),
    count: 0,
})

export const rasterizePixelArt = (
    source: HTMLCanvasElement,
    threshold: number,
    foreground: ImageArtForeground,
    artWidth: number,
    anchorWidth: number,
): BinaryImageArt => {
    if (
        !source.width ||
        !source.height ||
        !Number.isFinite(anchorWidth) ||
        anchorWidth <= 0
    ) {
        return emptyImageArt()
    }

    const width = Math.min(
        MAX_IMAGE_ART_GRID_SIZE,
        Math.max(1, Math.floor(artWidth / anchorWidth)),
    )

    let height = Math.max(
        1,
        Math.round((width * source.height) / source.width),
    )

    let finalWidth = width

    if (height > MAX_IMAGE_ART_GRID_SIZE) {
        finalWidth = Math.max(
            1,
            Math.round((width * MAX_IMAGE_ART_GRID_SIZE) / height),
        )
        height = MAX_IMAGE_ART_GRID_SIZE
    }

    const canvas = document.createElement('canvas')
    canvas.width = finalWidth
    canvas.height = height

    const context = canvas.getContext('2d', {
        willReadFrequently: true,
    })

    if (!context) return emptyImageArt()

    // Không làm mượt pixel khi thu nhỏ ảnh.
    context.imageSmoothingEnabled = false
    context.drawImage(
        source,
        0,
        0,
        finalWidth,
        height,
    )

    const image = context.getImageData(
        0,
        0,
        finalWidth,
        height,
    )

    const pixels = new Uint8Array(finalWidth * height)
    let count = 0

    for (let i = 0; i < pixels.length; i++) {
        const offset = i * 4

        if (image.data[offset + 3] < 16) continue

        const luminance =
            image.data[offset] * 0.2126 +
            image.data[offset + 1] * 0.7152 +
            image.data[offset + 2] * 0.0722

        const isForeground =
            foreground === 'dark'
                ? luminance < threshold
                : luminance >= threshold

        if (!isForeground) continue

        pixels[i] = 1
        count++
    }

    return {
        width: finalWidth,
        height,
        pixels,
        count,
    }
}
