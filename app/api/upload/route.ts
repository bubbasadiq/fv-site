import { put } from '@vercel/blob'
import { NextResponse } from 'next/server'

const MAX_FILE_SIZE = 10 * 1024 * 1024
const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])

export async function POST(request: Request) {
  const formData = await request.formData()
  const file = formData.get('file')

  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file first.' }, { status: 400 })
  if (file.size > MAX_FILE_SIZE) return NextResponse.json({ error: 'Files must be 10 MB or smaller.' }, { status: 400 })
  if (!allowedTypes.has(file.type)) return NextResponse.json({ error: 'Upload a PDF, JPG, PNG, or WEBP file.' }, { status: 400 })

  try {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-')
    const blob = await put(`asset-documents/${Date.now()}-${safeName}`, file, { access: 'private', addRandomSuffix: false })
    return NextResponse.json({ pathname: blob.pathname, filename: file.name, size: file.size, contentType: file.type })
  } catch (error) {
    console.error('[v0] Asset document upload failed:', error)
    return NextResponse.json({ error: 'Upload failed. Check the Blob connection and try again.' }, { status: 500 })
  }
}
