const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const connectDB = require("./config/database");
const app = express();
const userRoutes = require("./routes/user");
const adminRoutes = require("./routes/admin");
const nocache = require("nocache");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const passport = require("passport");
const flash = require("connect-flash");
const productImageRoutes = require('./routes/productImages');
const PORT = process.env.PORT || 3000;
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction) app.set('trust proxy', 1);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(nocache());
app.use('/uploads', productImageRoutes);

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
    store: MongoStore.create({
      mongoUrl: process.env.MONGODB_URI,
    }),
    cookie: {
      maxAge: SESSION_MAX_AGE_MS,
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
    },
  }),
);

app.use(passport.initialize());
app.use(passport.session());

app.set("view engine", "ejs");

app.set("views", path.join(__dirname, "views"));

app.use(express.static(path.join(__dirname, "public")));
app.use('/vendor/cropperjs', express.static(path.join(__dirname, '..', 'node_modules', 'cropperjs', 'dist')));

app.use(flash());

app.use("/", nocache(), userRoutes);

app.use("/admin", nocache(), adminRoutes);

connectDB()
  .then(() => {
    console.log("Database Connection Established...");
    app.listen(PORT, () => {
      console.log("server is listening on port" + " " + PORT);
    });
  })
  .catch((err) => {
    console.error("database cannot be Connected!!!");
  });
