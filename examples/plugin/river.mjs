// Plain ES module. No dependency on the OnePost source tree.
export default {
  name: 'river',
  apiVersion: 1,
  formats: {
    'river-card'({ article, options }) {
      const { slug, title, summary, date } = article
      return {
        path: 'cards/' + slug + '.json',
        text:
          JSON.stringify(
            {
              id: slug,
              headline: title,
              intro: summary,
              publishedOn: date,
              channel: options.channel ?? 'stories',
            },
            null,
            2,
          ) + '\n',
      }
    },
  },
  publishers: {
    // Example contract: GET returns the current JSON bytes with a strong ETag,
    // or 404. PUT accepts If-None-Match/If-Match at the same URL.
    async 'river-api'({ slug, file, options }) {
      const { endpoint, tokenEnv } = options
      const url = new URL(endpoint)
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !/^[A-Z][A-Z0-9_]*$/.test(tokenEnv)
      )
        throw Error('Check endpoint and tokenEnv')
      url.pathname = url.pathname.replace(/\/?$/, '/') + encodeURIComponent(slug)
      const token = process.env[tokenEnv]
      if (!token) throw Error('Missing environment variable ' + tokenEnv)
      const request = (method, extra = {}, body) =>
        fetch(url, {
          method,
          body,
          headers: { Authorization: 'Bearer ' + token, ...extra },
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
      const response = await request('GET')
      const key = 'river:' + url.href
      const condition = {}
      if (response.status === 404) condition['If-None-Match'] = '*'
      else if (response.status === 200) {
        if ((await response.text()) === file.text) return { key, commit: null }
        const etag = response.headers.get('etag')
        if (!etag?.startsWith('"')) throw Error('Cannot update without a strong ETag')
        condition['If-Match'] = etag
      } else throw Error('GET failed ' + response.status)
      return {
        key,
        async commit() {
          const saved = await request(
            'PUT',
            { ...condition, 'Content-Type': 'application/json' },
            file.text,
          )
          if (!saved.ok) throw Error('PUT failed ' + saved.status)
          return 'API accepted ' + slug
        },
      }
    },
  },
}
