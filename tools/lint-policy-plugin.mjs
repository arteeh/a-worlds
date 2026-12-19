const noComments = {
  meta: {
    type: 'problem',
    messages: {
      forbidden: 'Keep explanations in Markdown, not code comments.'
    },
    schema: []
  },
  create(context) {
    return {
      Program() {
        for (const token of context.sourceCode.getAllComments()) {
          if (token.type !== 'Shebang') {
            context.report({ loc: token.loc, messageId: 'forbidden' });
          }
        }
      }
    };
  }
};

export default {
  meta: { name: 'policy' },
  rules: {
    'no-comments': noComments
  }
};
