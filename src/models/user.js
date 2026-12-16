const mongoose = require('mongoose')
const validator = require('validator')

const userSchema = new mongoose.Schema({
    firstName: {
        type: String,
        required: true,
        minLength: 4,
        maxLength: 50
    },
    lastName: {
        type: String
    },
    emailId: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true,
        validate(value) {
            if(!validator.isEmail(value)){
                throw new Error("invalid email address:"+ value)
            }
        }
    },
    password: {
        type: String,
        required: function () { return !this.googleId; }
    },
    isBlocked: {
        type: Boolean,
        default: false
    },
    isVerified: {
        type: Boolean,
        default:false
    },
    googleId: {
        type: String,
        minlength: 1
    },
    phone: {
        type: String
    },
    addresses: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Address'
    }],
    wishlist: [{
        product: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Product'
        },
        addedAt: {
            type: Date,
            default: Date.now
        }
    }],
    walletBalance: {
        type: Number,
        default: 0
    }
},
{
    timestamps: true
})

// Email/password accounts do not have a Google ID. Keep Google IDs unique
// without indexing absent or null values.
userSchema.index(
    { googleId: 1 },
    {
        name: 'googleId_unique_string',
        unique: true,
        partialFilterExpression: { googleId: { $type: 'string' } }
    }
)

module.exports = mongoose.model("User",userSchema)
