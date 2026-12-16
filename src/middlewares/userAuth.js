const checkSession = (req, res, next) => {
    if(req.session.user) {
        next()
    } else {
        res.redirect('/login')
    }
}

const isLogin = (req, res, next) => {
    
    if(req.session.user) {
        res.redirect('/')
    } else {
        next()
    }
}

const handleOtpAccess = (req, res, next) => {
    if (req.session.userId && !req.session.user) {
      next();
    } else if (req.session.user) {
      res.redirect('/');
    } else {
      res.redirect('/login');
    }
  };

const handleResetAccess = (req, res, next) => {
    if (req.session.resetFlow && (!req.session.user || String(req.session.user._id) === String(req.session.resetFlow.userId))) return next();
    return res.redirect('/login/forgot-password');
};

module.exports = { checkSession, isLogin, handleOtpAccess, handleResetAccess }
