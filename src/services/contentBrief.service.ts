import { getGroqClient, GROQ_MODEL } from "./groq.service.js"

export interface ContentBrief {
  // Keywords (already exists but enhanced)
  keywords: {
    seedWord: string
    shortTail: string
    longTail: string
  }
  
  // LSI Keywords (exactly 8)
  lsiKeywords: string[]
  
  // NLP Entities (exactly 6 real ones)
  nlpEntities: string[]
  
  // NLP Terms
  nlpTerms: string[]
  
  // Intent Keywords split by type
  intentKeywords: {
    commercial: string[]
    transactional: string[]
    informational: string[]
  }
  
  // PPA Questions with enforced starters
  ppaQuestions: {
    yes: string[]
    no: string[]
    absolutely: string[]
  }
  
  // Hook Opener
  hookOpener: string
  
  // Content Structure
  contentStructure: {
    h2: string[]
    h3: string[]
  }
  
  // CTAs with contact info
  ctas: {
    primary: string
    secondary: string
    contactInfo: string
  }
  
  // EEAT Signals
  eeatSignals: {
    expertise: string[]
    authoritativeness: string[]
    trustworthiness: string[]
  }
  
  // Complete SEO Meta Block
  seoMeta: {
    metaDescription: string  // STRICT: 130-142 characters
    seoTitle: string         // 50-60 characters
    slug: string
    schemaMarkup: string
  }
}

export async function generateContentBrief(
  userId: string,
  params: {
    postTitle: string
    keywords: string[]
    tone: string
    language?: string
    existingDescription?: string
    brandName?: string
    contactPhone?: string
    contactEmail?: string
    contactWebsite?: string
    targetAudience?: string
    blogGoal?: string
    referenceContent?: string
  }
): Promise<ContentBrief> {
  const groq = await getGroqClient(userId)
  const language = params.language || 'English'

  const descriptionContext = params.existingDescription 
    ? `\nEXISTING CONTENT BRIEF/DESCRIPTION: ${params.existingDescription}\nUse this as context to make the content brief aligned with the intended content direction and structure.`
    : ''

  const brandContext = params.brandName || params.contactPhone || params.contactEmail || params.contactWebsite
    ? `\nBRAND INFORMATION:
- Brand Name: ${params.brandName || 'Not specified'}
- Contact Phone: ${params.contactPhone || 'Not specified'}
- Contact Email: ${params.contactEmail || 'Not specified'}
- Contact Website: ${params.contactWebsite || 'Not specified'}`
    : ''

  const audienceContext = params.targetAudience || params.blogGoal
    ? `\nTARGET AUDIENCE & GOAL:
- Target Audience: ${params.targetAudience || 'Not specified'}
- Blog Goal: ${params.blogGoal || 'Not specified'}`
    : ''

  const referenceContext = params.referenceContent
    ? `\nREFERENCE CONTENT: ${params.referenceContent.substring(0, 1000)}${params.referenceContent.length > 1000 ? '...' : ''}\nUse this reference content to make the brief more specific and accurate.`
    : ''

  const response = await groq.chat.completions.create({
    model: GROQ_MODEL,
    messages: [
      {
        role: "system",
        content: `You are an expert SEO content strategist. Generate a comprehensive content brief following strict character limits and exact counts.

Respond ONLY with valid JSON. No markdown, no backticks, no explanation.
Follow every rule EXACTLY — character counts and item counts are strict requirements.`
      },
      {
        role: "user",
        content: `Topic: ${params.postTitle}
Keywords: ${params.keywords.join(", ")}${descriptionContext}${brandContext}${audienceContext}${referenceContext}

Generate JSON:

{
  "keywords": {"seedWord": "1 word", "shortTail": "2-3 words", "longTail": "4-6 words"},
  "lsiKeywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5", "keyword6", "keyword7", "keyword8"],
  "nlpEntities": ["entity1", "entity2", "entity3", "entity4", "entity5", "entity6"],
  "nlpTerms": ["term1", "term2", "term3", "term4", "term5", "term6"],
  "intentKeywords": {"commercial": ["buy1", "buy2", "buy3"], "transactional": ["action1", "action2", "action3"], "informational": ["learn1", "learn2", "learn3"]},
  "ppaQuestions": {"yes": ["Yes question1", "Yes question2", "Yes question3"], "no": ["No question1", "No question2", "No question3"], "absolutely": ["Absolutely question1", "Absolutely question2", "Absolutely question3"]},
  "hookOpener": "engaging sentence",
  "contentStructure": {"h2": ["heading1", "heading2", "heading3", "heading4"], "h3": ["subheading1", "subheading2", "subheading3", "subheading4", "subheading5", "subheading6"]},
  "ctas": {"primary": "action phrase", "secondary": "alternative action", "contactInfo": "contact details"},
  "eeatSignals": {"expertise": ["signal1", "signal2", "signal3"], "authoritativeness": ["signal1", "signal2", "signal3"], "trustworthiness": ["signal1", "signal2", "signal3"]},
  "seoMeta": {
    "metaDescription": "130-142 character description with keyword",
    "seoTitle": "50-60 character title",
    "slug": "url-slug",
    "schemaMarkup": "schema string"
  }
}

Rules: 8 LSI keywords, 6 NLP entities, 3 PPA questions each, 4 H2 headings, 6 H3 headings.`
      }
    ],
    max_tokens: 990,
    temperature: 0.3,
  })

  const raw = response.choices[0]?.message?.content?.trim() || "{}"

  console.log("Content brief raw response:", raw.substring(0, 500))

  // Clean response in case model adds backticks
  let cleaned = raw
    .replace(/```json/g, "")
    .replace(/```/g, "")
    .trim()

  console.log("Content brief cleaned response:", cleaned.substring(0, 500))

  // Handle incomplete JSON by fixing truncated responses
  if (!cleaned.endsWith("}")) {
    // Try to close incomplete JSON
    const openBraces = (cleaned.match(/\{/g) || []).length
    const closeBraces = (cleaned.match(/\}/g) || []).length
    const needed = openBraces - closeBraces
    if (needed > 0) {
      cleaned += "}".repeat(needed)
    }
  }

  // Fix incomplete arrays
  cleaned = cleaned.replace(/\["[^"]*$/g, '[""]')
  cleaned = cleaned.replace(/\[[^,]*$/g, '[]')

  try {
    const parsed = JSON.parse(cleaned)
    console.log("Content brief parsed successfully:", Object.keys(parsed))

    // Validate and enforce strict counts
    const lsiKeywords = Array.isArray(parsed.lsiKeywords) 
      ? parsed.lsiKeywords.slice(0, 8) 
      : []
    
    const nlpEntities = Array.isArray(parsed.nlpEntities) 
      ? parsed.nlpEntities.slice(0, 6) 
      : []

    // Validate and enforce character limits
    let metaDesc = parsed.seoMeta?.metaDescription || ""
    if (metaDesc.length > 142) {
      metaDesc = trimToSentence(metaDesc, 142)
    }
    if (metaDesc.length < 130) {
      metaDesc = padMetaDescription(metaDesc, parsed.keywords?.longTail || "")
    }

    const seoTitle = (parsed.seoMeta?.seoTitle || params.postTitle).substring(0, 60)

    const hookOpener = (parsed.hookOpener || "").split(" ").slice(0, 15).join(" ")
    
    // Enhance CTAs with brand and contact info
    let primaryCTA = (parsed.ctas?.primary || "").split(" ").slice(0, 20).join(" ")
    if (params.brandName && !primaryCTA.toLowerCase().includes(params.brandName.toLowerCase())) {
      primaryCTA = `${primaryCTA} at ${params.brandName}`
    }
    
    let secondaryCTA = (parsed.ctas?.secondary || "").split(" ").slice(0, 20).join(" ")
    
    // Build contact info string
    const contactParts = [
      params.contactPhone,
      params.contactEmail,
      params.contactWebsite
    ].filter(Boolean)
    const contactInfo = contactParts.length > 0 
      ? (parsed.ctas?.contactInfo || "") + " " + contactParts.join(" | ")
      : (parsed.ctas?.contactInfo || "")

    const longTailKeyword = parsed.keywords?.longTail || params.keywords[0] || ""

    console.log("Content brief lsiKeywords count:", lsiKeywords.length)
    console.log("Content brief nlpEntities count:", nlpEntities.length)

    return {
      keywords: {
        seedWord: parsed.keywords?.seedWord || extractSeedWord(params.postTitle),
        shortTail: parsed.keywords?.shortTail || params.keywords[0] || "",
        longTail: longTailKeyword,
      },
      lsiKeywords: lsiKeywords.length === 8 ? lsiKeywords : generateFallbackLSI(params.keywords, 8),
      nlpEntities: nlpEntities.length === 6 ? nlpEntities : generateFallbackEntities(params.postTitle, 6),
      nlpTerms: Array.isArray(parsed.nlpTerms) ? parsed.nlpTerms : [],
      intentKeywords: {
        commercial: Array.isArray(parsed.intentKeywords?.commercial) ? parsed.intentKeywords.commercial : [],
        transactional: Array.isArray(parsed.intentKeywords?.transactional) ? parsed.intentKeywords.transactional : [],
        informational: Array.isArray(parsed.intentKeywords?.informational) ? parsed.intentKeywords.informational : [],
      },
      ppaQuestions: {
        yes: Array.isArray(parsed.ppaQuestions?.yes) ? parsed.ppaQuestions.yes.slice(0, 3) : [],
        no: Array.isArray(parsed.ppaQuestions?.no) ? parsed.ppaQuestions.no.slice(0, 3) : [],
        absolutely: Array.isArray(parsed.ppaQuestions?.absolutely) ? parsed.ppaQuestions.absolutely.slice(0, 3) : [],
      },
      hookOpener,
      contentStructure: {
        h2: Array.isArray(parsed.contentStructure?.h2) ? parsed.contentStructure.h2 : [],
        h3: Array.isArray(parsed.contentStructure?.h3) ? parsed.contentStructure.h3 : [],
      },
      ctas: {
        primary: primaryCTA,
        secondary: secondaryCTA,
        contactInfo: contactInfo,
      },
      eeatSignals: {
        expertise: Array.isArray(parsed.eeatSignals?.expertise) ? parsed.eeatSignals.expertise : [],
        authoritativeness: Array.isArray(parsed.eeatSignals?.authoritativeness) ? parsed.eeatSignals.authoritativeness : [],
        trustworthiness: Array.isArray(parsed.eeatSignals?.trustworthiness) ? parsed.eeatSignals.trustworthiness : [],
      },
      seoMeta: {
        metaDescription: metaDesc,
        seoTitle,
        slug: parsed.seoMeta?.slug || slugify(longTailKeyword || params.postTitle),
        schemaMarkup: parsed.seoMeta?.schemaMarkup || generateArticleSchema({
          title: params.postTitle,
          description: metaDesc,
          keywords: [
            parsed.keywords?.seedWord || "",
            parsed.keywords?.shortTail || "",
            longTailKeyword,
            ...params.keywords,
          ].filter(Boolean),
        }),
      },
    }

  } catch (e) {
    console.error("Content brief JSON parse failed:", e)
    console.error("Raw response:", raw)
    console.error("Cleaned response:", cleaned)
    return generateFallbackContentBrief(params)
  }
}

// Helper functions

function trimToSentence(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  const truncated = text.substring(0, maxLength)
  const lastPeriod = Math.max(
    truncated.lastIndexOf("."),
    truncated.lastIndexOf("!"),
    truncated.lastIndexOf("?")
  )
  if (lastPeriod > 100) {
    return truncated.substring(0, lastPeriod + 1)
  }
  const lastSpace = truncated.lastIndexOf(" ")
  return truncated.substring(0, lastSpace) + "."
}

function padMetaDescription(text: string, keyword: string): string {
  const additions = [
    ` Try it today.`,
    ` Start now.`,
    ` Learn more here.`,
    ` See how it works.`,
    ` Get started today.`,
  ]
  for (const add of additions) {
    if ((text + add).length >= 130 && (text + add).length <= 142) {
      return text + add
    }
  }
  return text
}

function extractSeedWord(title: string): string {
  const stopWords = new Set([
    "the","a","an","is","are","was","were","be","been","being",
    "have","has","had","do","does","did","will","would","could",
    "should","may","might","shall","can","need","dare","ought",
    "to","of","in","for","on","with","at","by","from","as",
    "into","through","during","about","against","between","into",
    "how","what","why","when","where","which","who","that","this",
  ])
  const words = title.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/)
  const meaningful = words.filter(w => w.length > 3 && !stopWords.has(w))
  return meaningful[0] || words[0] || title.split(" ")[0].toLowerCase()
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .split("-")
    .slice(0, 6)
    .join("-")
}

function generateArticleSchema(params: {
  title: string
  description: string
  keywords: string[]
}): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": params.title,
    "description": params.description,
    "keywords": params.keywords.join(", "),
    "author": {
      "@type": "Organization",
      "name": "AutoBlog"
    },
    "publisher": {
      "@type": "Organization",
      "name": "AutoBlog"
    }
  }, null, 2)
}

function generateFallbackLSI(keywords: string[], count: number): string[] {
  // Generate LSI keywords based on the actual topic
  const topicWords = keywords.flatMap(k => k.split(" ")).filter(w => w.length > 3)
  const fallbackLSI = [
    ...topicWords,
    "guide", "tutorial", "tips", "best practices", "strategies",
    "solutions", "benefits", "examples", "overview", "analysis"
  ]
  // Remove duplicates and return requested count
  return [...new Set(fallbackLSI)].slice(0, count)
}

function generateFallbackEntities(title: string, count: number): string[] {
  // Extract potential entities from title (basic fallback)
  const words = title.split(" ").filter(w => w.length > 3)
  return words.slice(0, count)
}

function generateFallbackContentBrief(params: {
  postTitle: string
  keywords: string[]
  tone: string
}): ContentBrief {
  const longTailKeyword = params.keywords.slice(0, 3).join(" ")
  
  return {
    keywords: {
      seedWord: extractSeedWord(params.postTitle),
      shortTail: params.keywords.slice(0, 2).join(" "),
      longTail: longTailKeyword,
    },
    lsiKeywords: generateFallbackLSI(params.keywords, 8),
    nlpEntities: generateFallbackEntities(params.postTitle, 6),
    nlpTerms: [],
    intentKeywords: {
      commercial: [],
      transactional: [],
      informational: [],
    },
    ppaQuestions: {
      yes: [],
      no: [],
      absolutely: [],
    },
    hookOpener: `Discover ${params.postTitle.toLowerCase()}`,
    contentStructure: {
      h2: [],
      h3: [],
    },
    ctas: {
      primary: "Learn more about this topic",
      secondary: "Get started today",
      contactInfo: "",
    },
    eeatSignals: {
      expertise: [],
      authoritativeness: [],
      trustworthiness: [],
    },
    seoMeta: {
      metaDescription: generateFallbackMeta(params.postTitle, longTailKeyword),
      seoTitle: params.postTitle.substring(0, 60),
      slug: slugify(longTailKeyword || params.postTitle),
      schemaMarkup: generateArticleSchema({
        title: params.postTitle,
        description: "",
        keywords: params.keywords,
      }),
    },
  }
}

function generateFallbackMeta(title: string, keyword: string): string {
  const base = `Discover ${title.toLowerCase()}. `
  const mid = keyword ? `Learn about ${keyword} with simple tips. ` : ""
  const end = "Get started today and see results fast."
  const full = base + mid + end
  return trimToSentence(full, 142)
}