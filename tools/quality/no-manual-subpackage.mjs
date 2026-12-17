// 僅分析可靜態識別的微信全域物件，區域參數、匯入與同名物件不受限。
const wrappers = new Set([
  'ChainExpression',
  'TSAsExpression',
  'TSTypeAssertion',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
])

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      manual: '普通分包由頁面路由載入，預下載請核對 app.json 的 preloadRule 及套件體積。',
      workers: "wx.preDownloadSubpackage 僅允許明確指定 packageType: 'workers' 的呼叫。",
    },
  },
  create(context) {
    const globalWxAliases = new WeakSet()
    const changedOptions = new WeakSet()
    const workerReads = new WeakSet()
    function binding(id) {
      for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper) {
        const variable = scope.set.get(id.name)
        if (variable) return variable
      }
    }

    // 只追蹤有唯一寫入來源的別名，避免循環或把後續賦值當成原始物件。
    function resolve(node) {
      const seen = new Set()
      while (node && !seen.has(node)) {
        seen.add(node)
        if (wrappers.has(node.type)) {
          node = node.expression
          continue
        }
        if (node.type !== 'Identifier') break
        const variable = binding(node)
        if (!variable?.defs.length) break
        const writes = variable.references.filter(
          (ref) => ref.isWrite() && ref.identifier.range[0] < node.range[0],
        )
        if (writes.length !== 1 || writes[0].identifier.parent.type === 'Property') break
        node = writes[0].writeExpr
      }
      return node
    }

    function isGlobal(node, key) {
      return node?.type === 'Identifier' && node.name === key && !binding(node)?.defs.length
    }
    function isWx(value) {
      const node = resolve(value)
      return (
        isGlobal(node, 'wx') ||
        (node?.type === 'Identifier' && globalWxAliases.has(binding(node))) ||
        (node?.type === 'MemberExpression' &&
          name(node.property, node.computed) === 'wx' &&
          isGlobal(resolve(node.object), 'globalThis'))
      )
    }
    function name(key, computed) {
      if (!computed && key.type === 'Identifier') return key.name
      const node = resolve(key)
      if (node?.type === 'Literal') return node.value
      if (node?.type === 'TemplateLiteral' && !node.expressions.length)
        return node.quasis[0].value.cooked
    }
    // 依原始物件追蹤別名寫入。補掛 success 等回調不改變分包類型。
    function trackWrite(member) {
      if (member.type !== 'MemberExpression') return
      const key = name(member.property, member.computed)
      if (key !== undefined && key !== 'packageType') return
      const object = resolve(member.object)
      if (object?.type === 'ObjectExpression') changedOptions.add(object)
    }
    function isWorkerOptions(arg) {
      const object = resolve(arg)
      if (object?.type !== 'ObjectExpression' || changedOptions.has(object)) return false
      for (const prop of [...object.properties].reverse()) {
        if (prop.type !== 'Property') return false
        const key = name(prop.key, prop.computed)
        if (key === undefined) return false
        if (key === 'packageType') return name(prop.value, true) === 'workers'
      }
      return false
    }

    function checkWorkersUse(node) {
      while (wrappers.has(node.parent.type)) node = node.parent
      const parent = node.parent
      if (
        parent.type === 'CallExpression' &&
        parent.callee === node &&
        isWorkerOptions(parent.arguments[0])
      )
        return
      if (
        parent.type === 'VariableDeclarator' &&
        parent.init === node &&
        parent.id.type === 'Identifier'
      ) {
        return markAlias(parent.id)
      }
      context.report({ node, messageId: 'workers' })
    }
    // 宣告只標記讀取位置。走到使用處才檢查參數，以涵蓋中途改寫而不受後續賦值影響。
    function markAlias(id) {
      const variable = binding(id)
      if (!variable) return
      for (const ref of variable.references) if (ref.isRead()) workerReads.add(ref.identifier)
    }
    function checkPattern(pattern, source) {
      if (pattern.type !== 'ObjectPattern') return
      const fromGlobal = isGlobal(resolve(source), 'globalThis')
      if (!fromGlobal && !isWx(source)) return
      for (const prop of pattern.properties) {
        if (prop.type !== 'Property') continue
        const key = name(prop.key, prop.computed)
        if (fromGlobal) {
          if (key === 'wx' && prop.value.type === 'Identifier') {
            const variable = binding(prop.value)
            if (variable) globalWxAliases.add(variable)
          }
          continue
        }
        if (key === 'loadSubpackage') context.report({ node: prop, messageId: 'manual' })
        if (key === 'preDownloadSubpackage') {
          if (prop.value.type === 'Identifier') markAlias(prop.value)
          else context.report({ node: prop, messageId: 'workers' })
        }
      }
    }
    return {
      Identifier(node) {
        if (workerReads.has(node)) checkWorkersUse(node)
      },
      MemberExpression(node) {
        const key = name(node.property, node.computed)
        if ((key !== 'loadSubpackage' && key !== 'preDownloadSubpackage') || !isWx(node.object))
          return
        if (key === 'loadSubpackage') context.report({ node, messageId: 'manual' })
        else checkWorkersUse(node)
      },
      VariableDeclarator(node) {
        checkPattern(node.id, node.init)
      },
      AssignmentExpression(node) {
        trackWrite(node.left)
        checkPattern(node.left, node.right)
      },
      UpdateExpression(node) {
        trackWrite(node.argument)
      },
      UnaryExpression(node) {
        if (node.operator === 'delete') trackWrite(node.argument)
      },
    }
  },
}
